
-- A shared row mutex serializes new business exposure and provisional healthcare holds.
-- The hold is NOT a financial ledger entry or an approved credit facility.
CREATE TABLE tibapay_credit_gates (
 user_id UUID PRIMARY KEY,
 revision BIGINT NOT NULL DEFAULT 0
);
CREATE TABLE tibapay_proposals (
 id UUID PRIMARY KEY,
 intake_id UUID NOT NULL REFERENCES tibapay_healthcare_intakes(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 principal BIGINT NOT NULL CHECK (principal > 0),
 terms JSONB NOT NULL,
 terms_hash CHAR(64) NOT NULL,
 legacy_hash CHAR(64) NOT NULL,
 state VARCHAR(30) NOT NULL DEFAULT 'prepared' CHECK (state IN ('prepared','acknowledged','declined','released')),
 prepared_by UUID NOT NULL,
 prepared_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 expires_at TIMESTAMP(3) NOT NULL,
 responded_at TIMESTAMP(3),
 CHECK (expires_at > prepared_at AND expires_at <= prepared_at + interval '10 minutes')
);
CREATE INDEX tibapay_proposals_user_id_state_expires_at_idx ON tibapay_proposals(user_id,state,expires_at);
CREATE INDEX tibapay_proposals_intake_id_prepared_at_idx ON tibapay_proposals(intake_id,prepared_at);
CREATE OR REPLACE FUNCTION tibapay_lock_credit_gate(borrower UUID) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO tibapay_credit_gates(user_id,revision) VALUES(borrower,1)
 ON CONFLICT(user_id) DO UPDATE SET revision=tibapay_credit_gates.revision+1;
END; $$;
CREATE OR REPLACE FUNCTION tibapay_guard_business_exposure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status NOT IN ('pending','resubmitted','offered','approved','disbursing','active','overdue','defaulted') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
   IF OLD.applicant_id=NEW.applicant_id AND OLD.status IN ('pending','resubmitted','offered','approved','disbursing','active','overdue','defaulted') AND NEW.amount<=OLD.amount THEN RETURN NEW; END IF;
 END IF;
 PERFORM tibapay_lock_credit_gate(NEW.applicant_id);
 IF EXISTS(SELECT 1 FROM tibapay_proposals WHERE user_id=NEW.applicant_id AND state IN ('prepared','acknowledged') AND expires_at > clock_timestamp()) THEN
   RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='TibaPay provisional credit hold conflict';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER tibapay_business_exposure_guard BEFORE INSERT OR UPDATE OF applicant_id,status,amount ON loan_applications
FOR EACH ROW EXECUTE FUNCTION tibapay_guard_business_exposure();
CREATE OR REPLACE FUNCTION tibapay_guard_proposal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (NEW.id,NEW.intake_id,NEW.user_id,NEW.principal,NEW.terms,NEW.terms_hash,NEW.legacy_hash,NEW.prepared_by,NEW.prepared_at,NEW.expires_at)
      IS DISTINCT FROM (OLD.id,OLD.intake_id,OLD.user_id,OLD.principal,OLD.terms,OLD.terms_hash,OLD.legacy_hash,OLD.prepared_by,OLD.prepared_at,OLD.expires_at)
   THEN RAISE EXCEPTION 'Immutable TibaPay proposal terms'; END IF;
   IF OLD.state IN ('declined','released') OR (OLD.state='acknowledged' AND NEW.state='prepared') THEN RAISE EXCEPTION 'Invalid TibaPay proposal transition'; END IF;
 END IF;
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
CREATE TRIGGER tibapay_proposal_guard BEFORE INSERT OR UPDATE ON tibapay_proposals FOR EACH ROW EXECUTE FUNCTION tibapay_guard_proposal();
