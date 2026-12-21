-- Prisma's legacy proposal expires_at is timestamp without time zone and stores UTC.
-- Comparing it to clock_timestamp() otherwise interprets it in the session's time
-- zone, prematurely expiring holds (or extending them west of UTC).
-- Scope UTC to these trigger functions only; no historical timestamps are changed.
ALTER FUNCTION tibapay_guard_proposal() SET timezone TO 'UTC';
ALTER FUNCTION tibapay_guard_business_exposure() SET timezone TO 'UTC';
