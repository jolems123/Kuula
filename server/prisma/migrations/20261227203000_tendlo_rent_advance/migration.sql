-- Non-binding, anonymous partner intake; separate from loans, payment and
-- credit decisions. A withdrawal tombstone cannot be reopened by delayed retries.
CREATE TABLE IF NOT EXISTS tendlo_rent_advance_intakes (
  reference TEXT PRIMARY KEY,
  payload JSONB,
  payload_hash TEXT,
  requested_advance BIGINT,
  status TEXT NOT NULL CHECK (status IN ('received','scope_reviewed','not_supported','withdrawn')),
  review_note TEXT,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((status = 'withdrawn') OR (payload IS NOT NULL AND payload_hash IS NOT NULL AND requested_advance > 0))
);
CREATE INDEX IF NOT EXISTS tendlo_rent_advance_queue ON tendlo_rent_advance_intakes(status,created_at DESC);
