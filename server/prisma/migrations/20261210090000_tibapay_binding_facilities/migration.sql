-- Binding healthcare facilities on Kuula's production loan engine. Additive only:
-- no existing table, column or business-lending rule is changed.

CREATE TABLE tibapay_facilities (
  intake_id uuid PRIMARY KEY REFERENCES tibapay_healthcare_intakes(id) ON DELETE RESTRICT,
  application_id uuid NOT NULL UNIQUE REFERENCES loan_applications(id) ON DELETE RESTRICT,
  proposal_id uuid NOT NULL UNIQUE REFERENCES tibapay_proposals(id) ON DELETE RESTRICT,
  partner_request_id uuid NOT NULL UNIQUE REFERENCES partner_financing_requests(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  bill_ref varchar(100) NOT NULL UNIQUE,
  hospital_ref varchar(100) NOT NULL,
  principal bigint NOT NULL CHECK (principal > 0),
  total bigint NOT NULL CHECK (total >= principal),
  agreement_version varchar(60) NOT NULL,
  agreement_hash char(64) NOT NULL,
  terms jsonb NOT NULL,
  state varchar(20) NOT NULL DEFAULT 'offered'
    CHECK (state IN ('offered','accepted','reserved','disbursing','active','closed','expired','declined','cancelled')),
  offered_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  offered_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  offer_expires_at timestamptz NOT NULL,
  challenge_hash char(64),
  challenge_sent_at timestamptz,
  accepted_at timestamptz,
  settled_at timestamptz,
  closed_at timestamptz,
  event_version integer NOT NULL DEFAULT 0 CHECK (event_version >= 0),
  last_snapshot_hash char(64),
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (accepted_at IS NOT NULL OR state IN ('offered','expired','declined','cancelled'))
);
CREATE INDEX tibapay_facilities_state_idx ON tibapay_facilities(state, updated_at);
CREATE INDEX tibapay_facilities_user_idx ON tibapay_facilities(user_id);
CREATE INDEX tibapay_facilities_hospital_idx ON tibapay_facilities(hospital_ref, state);

-- One live reservation per facility; consumed when finance releases the payout and
-- released only after a provider-confirmed failure or a cancellation before dispatch.
CREATE TABLE tibapay_capital_reservations (
  id uuid PRIMARY KEY,
  intake_id uuid NOT NULL UNIQUE REFERENCES tibapay_facilities(intake_id) ON DELETE RESTRICT,
  amount bigint NOT NULL CHECK (amount > 0),
  required_funds bigint NOT NULL CHECK (required_funds >= amount),
  state varchar(20) NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','consumed','released')),
  liquidity_snapshot jsonb NOT NULL,
  reserved_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reserved_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  consumed_at timestamptz,
  released_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  released_at timestamptz,
  release_reason text,
  batch_id uuid UNIQUE,
  CHECK (state <> 'consumed' OR consumed_at IS NOT NULL),
  CHECK ((state = 'released') = (released_at IS NOT NULL AND release_reason IS NOT NULL))
);
CREATE INDEX tibapay_capital_reservations_state_idx ON tibapay_capital_reservations(state);

-- Transactional outbox: written in the same transaction as the state it describes.
CREATE TABLE tibapay_outbox_events (
  id uuid PRIMARY KEY,
  sequence bigserial NOT NULL UNIQUE,
  aggregate_id uuid NOT NULL,
  aggregate_version integer NOT NULL CHECK (aggregate_version > 0),
  event_type varchar(60) NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  delivered_at timestamptz,
  last_error varchar(300),
  UNIQUE (aggregate_id, aggregate_version)
);
CREATE INDEX tibapay_outbox_pending_idx ON tibapay_outbox_events(next_attempt_at) WHERE delivered_at IS NULL;

-- Single-use nonces for signed partner requests (replay protection).
CREATE TABLE tibapay_request_nonces (
  nonce varchar(64) PRIMARY KEY,
  seen_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX tibapay_request_nonces_seen_idx ON tibapay_request_nonces(seen_at);

-- Idempotent repayment initiation from TibaPay: one key, one provider collection.
CREATE TABLE tibapay_repayment_requests (
  idempotency_key varchar(80) PRIMARY KEY,
  intake_id uuid NOT NULL REFERENCES tibapay_facilities(intake_id) ON DELETE RESTRICT,
  amount bigint NOT NULL CHECK (amount > 0),
  reference varchar(100) NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX tibapay_repayment_requests_intake_idx ON tibapay_repayment_requests(intake_id, created_at);

-- Posted agreement terms and confirmed history must not be rewritten.
CREATE OR REPLACE FUNCTION tibapay_facility_terms_immutable() RETURNS trigger AS $$
BEGIN
  IF NEW.terms IS DISTINCT FROM OLD.terms OR NEW.agreement_hash IS DISTINCT FROM OLD.agreement_hash
     OR NEW.principal IS DISTINCT FROM OLD.principal OR NEW.total IS DISTINCT FROM OLD.total
     OR NEW.application_id IS DISTINCT FROM OLD.application_id OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'tibapay facility agreement terms are immutable';
  END IF;
  IF OLD.state IN ('closed','expired','declined','cancelled') AND NEW.state IS DISTINCT FROM OLD.state THEN
    RAISE EXCEPTION 'tibapay facility in a final state cannot change state';
  END IF;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER tibapay_facility_terms_immutable BEFORE UPDATE ON tibapay_facilities
  FOR EACH ROW EXECUTE FUNCTION tibapay_facility_terms_immutable();

CREATE OR REPLACE FUNCTION tibapay_outbox_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'tibapay outbox events cannot be deleted'; END IF;
  IF NEW.payload IS DISTINCT FROM OLD.payload OR NEW.event_type IS DISTINCT FROM OLD.event_type
     OR NEW.aggregate_id IS DISTINCT FROM OLD.aggregate_id OR NEW.aggregate_version IS DISTINCT FROM OLD.aggregate_version THEN
    RAISE EXCEPTION 'tibapay outbox event content is immutable';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER tibapay_outbox_append_only BEFORE UPDATE OR DELETE ON tibapay_outbox_events
  FOR EACH ROW EXECUTE FUNCTION tibapay_outbox_append_only();

-- A provisional proposal becomes 'converted' in the same transaction that creates the
-- binding Kuula loan offer. The hold is replaced, not released, and the record of the
-- patient's acknowledgement stays intact.
ALTER TABLE tibapay_proposals DROP CONSTRAINT tibapay_proposals_state_check;
ALTER TABLE tibapay_proposals ADD CONSTRAINT tibapay_proposals_state_check
  CHECK (state IN ('prepared','acknowledged','declined','released','converted'));

CREATE OR REPLACE FUNCTION tibapay_guard_proposal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (NEW.id,NEW.intake_id,NEW.user_id,NEW.principal,NEW.terms,NEW.terms_hash,NEW.legacy_hash,NEW.prepared_by,NEW.prepared_at,NEW.expires_at)
      IS DISTINCT FROM (OLD.id,OLD.intake_id,OLD.user_id,OLD.principal,OLD.terms,OLD.terms_hash,OLD.legacy_hash,OLD.prepared_by,OLD.prepared_at,OLD.expires_at)
   THEN RAISE EXCEPTION 'Immutable TibaPay proposal terms'; END IF;
   IF OLD.state IN ('declined','released','converted') OR (OLD.state='acknowledged' AND NEW.state='prepared') THEN RAISE EXCEPTION 'Invalid TibaPay proposal transition'; END IF;
   IF NEW.state='converted' AND OLD.state<>'acknowledged' THEN RAISE EXCEPTION 'Only an acknowledged TibaPay proposal can be converted'; END IF;
 END IF;
 IF TG_OP='INSERT' AND NEW.state='converted' THEN RAISE EXCEPTION 'Invalid TibaPay proposal transition'; END IF;
 IF NEW.state NOT IN ('prepared','acknowledged') THEN RETURN NEW; END IF;
 PERFORM tibapay_lock_credit_gate(NEW.user_id);
 IF NEW.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'TibaPay proposal expired'; END IF;
 IF NOT EXISTS(SELECT 1 FROM tibapay_healthcare_intakes WHERE id=NEW.intake_id AND user_id=NEW.user_id AND amount=NEW.principal AND status='review_required') THEN RAISE EXCEPTION 'Invalid TibaPay proposal intake'; END IF;
 IF EXISTS(SELECT 1 FROM loan_applications WHERE applicant_id=NEW.user_id AND status IN ('pending','resubmitted','offered','approved','disbursing','active','overdue','defaulted')) OR
 EXISTS(SELECT 1 FROM tibapay_proposals WHERE user_id=NEW.user_id AND id<>NEW.id AND state IN ('prepared','acknowledged') AND expires_at > clock_timestamp()) THEN
   RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='TibaPay provisional credit hold conflict';
 END IF;
 RETURN NEW;
END; $$;

-- Intakes that became binding Kuula offers move beyond review.
ALTER TABLE tibapay_healthcare_intakes DROP CONSTRAINT tibapay_healthcare_intakes_status_check;
ALTER TABLE tibapay_healthcare_intakes ADD CONSTRAINT tibapay_healthcare_intakes_status_check
  CHECK (status IN ('review_required','withdrawn','financing','financed'));
