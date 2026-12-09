
CREATE TABLE tibapay_link_consents (
 user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 partner_ref VARCHAR(100) NOT NULL,
 token_hash CHAR(64) NOT NULL UNIQUE,
 version VARCHAR(40) NOT NULL,
 issued_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 expires_at TIMESTAMP(3) NOT NULL,
 consumed_at TIMESTAMP(3)
);
CREATE TABLE tibapay_borrower_links (
 id UUID PRIMARY KEY,
 user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 partner_ref VARCHAR(100) NOT NULL UNIQUE,
 consent_version VARCHAR(40) NOT NULL,
 linked_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 revoked_at TIMESTAMP(3)
);
CREATE TABLE tibapay_healthcare_intakes (
 id UUID PRIMARY KEY,
 user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 bill_ref VARCHAR(100) NOT NULL UNIQUE,
 hospital_ref VARCHAR(100) NOT NULL,
 amount BIGINT NOT NULL CHECK (amount > 0 AND amount <= 2000000),
 installments INTEGER NOT NULL CHECK (installments BETWEEN 1 AND 3),
 payload_hash CHAR(64) NOT NULL,
 status VARCHAR(40) NOT NULL DEFAULT 'review_required' CHECK (status IN ('review_required','withdrawn')),
 exposure_snapshot JSONB NOT NULL,
 created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX tibapay_healthcare_intakes_user_id_created_at_idx ON tibapay_healthcare_intakes(user_id, created_at);
CREATE INDEX tibapay_healthcare_intakes_status_created_at_idx ON tibapay_healthcare_intakes(status, created_at);
