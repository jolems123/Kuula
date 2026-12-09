
CREATE TABLE tibapay_legacy_exposures (
 user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 snapshot_hash CHAR(64) NOT NULL,
 observed_at TIMESTAMP(3) NOT NULL,
 received_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 payload JSONB NOT NULL,
 verified_by UUID,
 verified_at TIMESTAMP(3),
 verification_ref VARCHAR(160),
 CHECK ((verified_by IS NULL AND verified_at IS NULL AND verification_ref IS NULL) OR (verified_by IS NOT NULL AND verified_at IS NOT NULL AND verification_ref IS NOT NULL))
);
CREATE INDEX tibapay_legacy_exposures_verified_at_idx ON tibapay_legacy_exposures(verified_at);
