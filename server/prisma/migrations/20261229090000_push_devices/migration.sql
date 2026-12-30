-- Phones that asked for alerts from the customer app, and which notifications were already sent to them.
-- A phone belongs to one signed-in session: ending the session ends its alerts.
CREATE TABLE IF NOT EXISTS push_devices (
  token TEXT PRIMARY KEY,
  platform TEXT NOT NULL CHECK (platform IN ('ios','android')),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id UUID NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  created_at TIMESTAMP(3) NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC'),
  updated_at TIMESTAMP(3) NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')
);
CREATE INDEX IF NOT EXISTS push_devices_user_idx ON push_devices(user_id);
CREATE INDEX IF NOT EXISTS push_devices_session_idx ON push_devices(session_id);
CREATE TABLE IF NOT EXISTS push_deliveries (
  notification_id UUID PRIMARY KEY REFERENCES notifications(id) ON DELETE CASCADE,
  claimed_at TIMESTAMP(3) NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')
);
