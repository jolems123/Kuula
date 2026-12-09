-- Hospital commercial terms (discount and limited recourse) signed by the hospital in
-- TibaPay, and the recourse claims recovered by netting against later payouts.
-- Additive only. Existing loans, payouts and journals are unchanged (new columns default to 0).

CREATE TABLE tibapay_hospital_terms (
  id uuid PRIMARY KEY,
  hospital_ref varchar(100) NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  discount_bps integer NOT NULL CHECK (discount_bps BETWEEN 0 AND 2000),
  recourse_days integer NOT NULL CHECK (recourse_days BETWEEN 1 AND 180),
  approval_ref varchar(120) NOT NULL,
  terms jsonb NOT NULL,
  terms_hash char(64) NOT NULL,
  state varchar(20) NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed','accepted','superseded','withdrawn')),
  proposed_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  proposed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  accepted_at timestamptz,
  signer_ref varchar(100),
  signer_name varchar(160),
  UNIQUE (hospital_ref, version),
  CHECK ((state = 'accepted' OR state = 'superseded') = (accepted_at IS NOT NULL) OR state = 'withdrawn')
);
CREATE UNIQUE INDEX tibapay_hospital_terms_one_accepted ON tibapay_hospital_terms(hospital_ref) WHERE state = 'accepted';
CREATE UNIQUE INDEX tibapay_hospital_terms_one_proposed ON tibapay_hospital_terms(hospital_ref) WHERE state = 'proposed';

CREATE OR REPLACE FUNCTION tibapay_hospital_terms_immutable() RETURNS trigger AS $$
BEGIN
  IF NEW.terms IS DISTINCT FROM OLD.terms OR NEW.terms_hash IS DISTINCT FROM OLD.terms_hash OR NEW.discount_bps IS DISTINCT FROM OLD.discount_bps
     OR NEW.recourse_days IS DISTINCT FROM OLD.recourse_days OR NEW.hospital_ref IS DISTINCT FROM OLD.hospital_ref OR NEW.version IS DISTINCT FROM OLD.version THEN
    RAISE EXCEPTION 'tibapay hospital terms are immutable';
  END IF;
  IF OLD.state IN ('superseded','withdrawn') OR (OLD.state = 'accepted' AND NEW.state NOT IN ('accepted','superseded')) THEN
    RAISE EXCEPTION 'invalid tibapay hospital terms transition';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER tibapay_hospital_terms_immutable BEFORE UPDATE ON tibapay_hospital_terms FOR EACH ROW EXECUTE FUNCTION tibapay_hospital_terms_immutable();

ALTER TABLE tibapay_facilities ADD COLUMN hospital_terms_id uuid REFERENCES tibapay_hospital_terms(id) ON DELETE RESTRICT;
ALTER TABLE tibapay_facilities ADD COLUMN discount_amount bigint NOT NULL DEFAULT 0 CHECK (discount_amount >= 0);

-- Payout legs and their ledger transactions carry the discount and any recourse netted.
ALTER TABLE disbursement_legs ADD COLUMN merchant_discount bigint NOT NULL DEFAULT 0 CHECK (merchant_discount >= 0);
ALTER TABLE disbursement_legs ADD COLUMN recourse_offset bigint NOT NULL DEFAULT 0 CHECK (recourse_offset >= 0);
ALTER TABLE transactions ADD COLUMN merchant_discount bigint NOT NULL DEFAULT 0 CHECK (merchant_discount >= 0);
ALTER TABLE transactions ADD COLUMN recourse_offset bigint NOT NULL DEFAULT 0 CHECK (recourse_offset >= 0);

CREATE TABLE tibapay_recourse_claims (
  id uuid PRIMARY KEY,
  intake_id uuid NOT NULL REFERENCES tibapay_facilities(intake_id) ON DELETE RESTRICT,
  hospital_ref varchar(100) NOT NULL,
  terms_id uuid NOT NULL REFERENCES tibapay_hospital_terms(id) ON DELETE RESTRICT,
  reason varchar(30) NOT NULL CHECK (reason IN ('fraudulent_bill','inflated_bill','service_not_delivered','duplicate_bill')),
  amount bigint NOT NULL CHECK (amount > 0),
  recovered_amount bigint NOT NULL DEFAULT 0 CHECK (recovered_amount >= 0 AND recovered_amount <= amount),
  evidence_ref varchar(160) NOT NULL,
  rationale text NOT NULL,
  state varchar(20) NOT NULL DEFAULT 'open' CHECK (state IN ('open','accepted','disputed','upheld','withdrawn','recovered')),
  opened_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  opened_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  responded_at timestamptz,
  responder_ref varchar(100),
  responder_name varchar(160),
  response_note text,
  resolved_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  resolved_at timestamptz,
  resolution_note text,
  accrual_transaction_id uuid UNIQUE REFERENCES transactions(id) ON DELETE RESTRICT,
  CHECK (resolved_by IS NULL OR resolved_by <> opened_by)
);
CREATE INDEX tibapay_recourse_claims_hospital_idx ON tibapay_recourse_claims(hospital_ref, state);

CREATE TABLE tibapay_recourse_offsets (
  id uuid PRIMARY KEY,
  claim_id uuid NOT NULL REFERENCES tibapay_recourse_claims(id) ON DELETE RESTRICT,
  batch_id uuid NOT NULL REFERENCES disbursement_batches(id) ON DELETE RESTRICT,
  leg_id uuid NOT NULL REFERENCES disbursement_legs(id) ON DELETE RESTRICT,
  amount bigint NOT NULL CHECK (amount > 0),
  state varchar(20) NOT NULL DEFAULT 'planned' CHECK (state IN ('planned','recovered','released')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  settled_at timestamptz
);
CREATE INDEX tibapay_recourse_offsets_claim_idx ON tibapay_recourse_offsets(claim_id, state);
CREATE INDEX tibapay_recourse_offsets_leg_idx ON tibapay_recourse_offsets(leg_id, state);

-- With a hospital discount or netted recourse, the cash required is less than the bill.
-- Replace "required_funds >= amount" with "required_funds > 0" (found by definition).
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'tibapay_capital_reservations'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) ILIKE '%required_funds >= amount%'
  LOOP
    EXECUTE format('ALTER TABLE tibapay_capital_reservations DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE tibapay_capital_reservations ADD CONSTRAINT tibapay_capital_reservations_required_funds_positive CHECK (required_funds > 0);

-- The borrower's obligation follows how much of the bill has been settled. A hospital
-- discount and netted recourse settle the bill just as cash does, so they count here.
-- Identical to the previous definition except for the settled-value sum.
CREATE OR REPLACE FUNCTION ensure_partial_disbursement_repayment()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_application_id uuid;
  v_user_id uuid;
  v_loan_id text;
  v_approved_amount bigint;
  v_settled_amount bigint;
  v_contract_total bigint;
  v_term_days integer;
  v_obligation bigint;
  v_due_at timestamptz;
  v_existing_due_at timestamptz;
  v_repayment_id uuid;
  v_amount_paid bigint;
BEGIN
  IF NEW.status <> 'settled' OR OLD.status = 'settled' THEN
    RETURN NEW;
  END IF;

  SELECT b.application_id, b.user_id, b.loan_id, b.approved_amount,
         a.total, a.term_days
    INTO v_application_id, v_user_id, v_loan_id, v_approved_amount,
         v_contract_total, v_term_days
  FROM disbursement_batches b
  JOIN loan_applications a ON a.id = b.application_id
  WHERE b.id = NEW.batch_id
  FOR UPDATE;

  IF v_application_id IS NULL OR v_approved_amount <= 0 THEN
    RAISE EXCEPTION 'Disbursement batch is not linked to a valid application';
  END IF;

  SELECT COALESCE(SUM(amount + customer_fee + merchant_discount + recourse_offset) FILTER (WHERE status = 'settled'), 0)::bigint
    INTO v_settled_amount
  FROM disbursement_legs
  WHERE batch_id = NEW.batch_id;

  v_obligation := CEIL((v_contract_total::numeric * v_settled_amount::numeric) / v_approved_amount::numeric)::bigint;
  v_due_at := CURRENT_TIMESTAMP + make_interval(days => v_term_days);

  SELECT id, amount_paid, due_date
    INTO v_repayment_id, v_amount_paid, v_existing_due_at
  FROM repayments
  WHERE user_id = v_user_id AND loan_id = v_loan_id
  ORDER BY created_at ASC
  LIMIT 1
  FOR UPDATE;

  IF v_repayment_id IS NULL THEN
    INSERT INTO repayments (id, loan_id, user_id, total, amount_paid, due_date, status, attempts, created_at)
    VALUES (gen_random_uuid(), v_loan_id, v_user_id, v_obligation, 0, v_due_at, 'scheduled', '[]'::jsonb, CURRENT_TIMESTAMP);
  ELSE
    UPDATE repayments
       SET total = GREATEST(v_obligation, COALESCE(v_amount_paid, 0)),
           due_date = COALESCE(v_existing_due_at, due_date, v_due_at),
           status = CASE
             WHEN COALESCE(v_amount_paid, 0) >= v_obligation THEN 'paid'
             WHEN status = 'paid' THEN 'scheduled'
             ELSE status
           END
     WHERE id = v_repayment_id;
  END IF;

  RETURN NEW;
END;
$$;
