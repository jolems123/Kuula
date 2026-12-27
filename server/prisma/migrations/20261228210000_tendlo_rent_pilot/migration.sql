-- Synthetic rehearsal controls; no link to real customer, loan or payment accounts.
ALTER TABLE tendlo_rent_lab_runs ADD COLUMN IF NOT EXISTS pilot_required BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE IF NOT EXISTS tendlo_rent_pilot_reviews (
  run_id TEXT PRIMARY KEY REFERENCES tendlo_rent_lab_runs(id),
  snapshot JSONB NOT NULL,
  snapshot_hash TEXT NOT NULL CHECK(snapshot_hash ~ '^[a-f0-9]{64}$'),
  maker TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS tendlo_rent_pilot_signoffs (
  run_id TEXT PRIMARY KEY REFERENCES tendlo_rent_pilot_reviews(run_id),
  checker TEXT NOT NULL,
  snapshot_hash TEXT NOT NULL CHECK(snapshot_hash ~ '^[a-f0-9]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS tendlo_rent_pilot_fixtures (
  event_id TEXT PRIMARY KEY CHECK(event_id ~ '^SIM-[A-Z0-9-]{6,64}$'),
  receipt_id TEXT NOT NULL REFERENCES tendlo_rent_lab_receipts(id),
  payload JSONB NOT NULL,
  payload_hash TEXT NOT NULL CHECK(payload_hash ~ '^[a-f0-9]{64}$'),
  actor TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS tendlo_rent_pilot_fixture_receipt ON tendlo_rent_pilot_fixtures(receipt_id,created_at);
DROP TRIGGER IF EXISTS tendlo_pilot_review_immutable ON tendlo_rent_pilot_reviews;
CREATE TRIGGER tendlo_pilot_review_immutable BEFORE UPDATE OR DELETE ON tendlo_rent_pilot_reviews FOR EACH ROW EXECUTE FUNCTION forbid_tendlo_lab_event_change();
DROP TRIGGER IF EXISTS tendlo_pilot_signoff_immutable ON tendlo_rent_pilot_signoffs;
CREATE TRIGGER tendlo_pilot_signoff_immutable BEFORE UPDATE OR DELETE ON tendlo_rent_pilot_signoffs FOR EACH ROW EXECUTE FUNCTION forbid_tendlo_lab_event_change();
DROP TRIGGER IF EXISTS tendlo_pilot_fixture_immutable ON tendlo_rent_pilot_fixtures;
CREATE TRIGGER tendlo_pilot_fixture_immutable BEFORE UPDATE OR DELETE ON tendlo_rent_pilot_fixtures FOR EACH ROW EXECUTE FUNCTION forbid_tendlo_lab_event_change();
