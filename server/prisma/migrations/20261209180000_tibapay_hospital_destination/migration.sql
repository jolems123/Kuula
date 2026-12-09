
CREATE TABLE tibapay_hospital_destinations (
 hospital_ref VARCHAR(100) PRIMARY KEY,
 source_hash CHAR(64) NOT NULL,
 account_hash CHAR(64),
 network VARCHAR(10),
 masked_account VARCHAR(20),
 source_verified_at TIMESTAMP(3),
 observed_at TIMESTAMP(3) NOT NULL,
 profile_id UUID,
 profile_verified_by UUID,
 checked_by UUID,
 checked_at TIMESTAMP(3),
 evidence_ref VARCHAR(160),
 CHECK (network IS NULL OR network IN ('mtn','airtel')),
 CHECK ((account_hash IS NULL AND network IS NULL AND masked_account IS NULL AND source_verified_at IS NULL)
 OR (account_hash IS NOT NULL AND network IS NOT NULL AND masked_account IS NOT NULL AND source_verified_at IS NOT NULL)),
 CHECK ((profile_id IS NULL AND profile_verified_by IS NULL AND checked_by IS NULL AND checked_at IS NULL AND evidence_ref IS NULL)
 OR (profile_id IS NOT NULL AND profile_verified_by IS NOT NULL AND checked_by IS NOT NULL AND checked_at IS NOT NULL AND evidence_ref IS NOT NULL AND profile_verified_by<>checked_by AND account_hash IS NOT NULL))
);
