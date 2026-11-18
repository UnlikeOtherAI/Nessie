-- The same lookup for a mailbox's health alerts, by
-- `user_alerts.mailbox_connection_id` (`20261118150000_connection_health`).
-- CONCURRENTLY and alone in its migration, for the reason given beside the
-- comms connection's index.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "user_alerts_mailbox_connection_id_idx"
  ON "user_alerts" ("mailbox_connection_id");
