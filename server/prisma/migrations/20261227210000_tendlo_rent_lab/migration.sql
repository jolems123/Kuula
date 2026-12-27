-- Explicitly hypothetical capital budget, simulation cases and receipts.
-- These tables have no foreign keys into borrowers, real wallets or facilities.
CREATE TABLE IF NOT EXISTS tendlo_rent_lab_budget (
  id TEXT PRIMARY KEY CHECK (id='simulation'),
  cap BIGINT NOT NULL CHECK (cap BETWEEN 0 AND 10000000000),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO tendlo_rent_lab_budget(id,cap) VALUES('simulation',0) ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS tendlo_rent_lab_runs (
  id TEXT PRIMARY KEY,
  assumptions JSONB NOT NULL,
  economics JSONB NOT NULL,
  advance BIGINT NOT NULL CHECK(advance BETWEEN 1 AND 120000000),
  status TEXT NOT NULL CHECK(status IN ('draft','reserved','funded_test','cancelled','completed_test')),
  maker TEXT NOT NULL,
  checker TEXT,
  as_of_month INTEGER NOT NULL DEFAULT 0 CHECK(as_of_month BETWEEN 0 AND 12),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS tendlo_rent_lab_run_state ON tendlo_rent_lab_runs(status,created_at DESC);
CREATE TABLE IF NOT EXISTS tendlo_rent_lab_receipts (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES tendlo_rent_lab_runs(id),
  reference TEXT NOT NULL UNIQUE CHECK(reference ~ '^SIM-[A-Z0-9-]{6,64}$'),
  expected BIGINT NOT NULL CHECK(expected BETWEEN 1 AND 120000000),
  observed BIGINT CHECK(observed BETWEEN 0 AND 120000000),
  status TEXT NOT NULL CHECK(status IN ('pending','mismatch','matched','void')),
  maker TEXT NOT NULL,
  checker TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  checked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS tendlo_rent_lab_receipt_run ON tendlo_rent_lab_receipts(run_id,created_at);
CREATE TABLE IF NOT EXISTS tendlo_rent_lab_reversals (
  receipt_id TEXT PRIMARY KEY REFERENCES tendlo_rent_lab_receipts(id),
  actor TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS tendlo_rent_lab_events (
  id TEXT PRIMARY KEY,
  run_id TEXT REFERENCES tendlo_rent_lab_runs(id),
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  details JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE OR REPLACE FUNCTION forbid_tendlo_lab_event_change() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'Tendlo simulation events are append-only'; END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS tendlo_lab_event_immutable ON tendlo_rent_lab_events;
CREATE TRIGGER tendlo_lab_event_immutable BEFORE UPDATE OR DELETE ON tendlo_rent_lab_events FOR EACH ROW EXECUTE FUNCTION forbid_tendlo_lab_event_change();

DROP TRIGGER IF EXISTS tendlo_lab_reversal_immutable ON tendlo_rent_lab_reversals;
CREATE TRIGGER tendlo_lab_reversal_immutable BEFORE UPDATE OR DELETE ON tendlo_rent_lab_reversals FOR EACH ROW EXECUTE FUNCTION forbid_tendlo_lab_event_change();
