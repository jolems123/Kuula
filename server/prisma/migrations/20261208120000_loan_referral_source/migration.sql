-- Partner attribution for customers and applications that arrive through a
-- partner deep link (currently only Tendlo). The value is an allowlisted
-- partner code, never personal data. Existing rows stay NULL (no referral).
ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_source TEXT;
ALTER TABLE loan_applications ADD COLUMN IF NOT EXISTS referral_source TEXT;
