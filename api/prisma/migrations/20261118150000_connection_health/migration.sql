-- A person's own mail or calendar connection that stops working tells its
-- owner, once per change of its health (docs/standards/capability-health-alerts.md,
-- "A person's mail and calendar"). Additive only.
--
-- `comms_connections` (Google and Microsoft) gains the remedy-naming reason
-- and its revision; `mailbox_connections` (a mailbox by address and password)
-- already keeps its reason in words and gains the revision only. The bell row
-- names the connection it is about, so it is revalidated against the
-- connection's live health and deleted with the connection.
--
-- `user_alerts` is written by every mention, so nothing here scans it under a
-- lock that blocks writers: the columns are catalog-only, the foreign keys are
-- added NOT VALID (they bind every new write at once) and
-- `20261118150300_user_alerts_connection_fk_validate` validates the existing
-- rows, all NULL, under a lock that blocks no reads or writes. The indexes are
-- built CONCURRENTLY, each in a migration of its own.
ALTER TYPE "UserAlertKind" ADD VALUE IF NOT EXISTS 'connection_health';

ALTER TABLE "comms_connections" ADD COLUMN "health_reason" TEXT,
ADD COLUMN "health_revision" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "comms_connections" ADD CONSTRAINT "comms_connections_health_reason_check"
  CHECK ("health_reason" IS NULL OR "health_reason" IN ('sign_in_again', 'calendar_not_allowed'));

ALTER TABLE "mailbox_connections" ADD COLUMN "health_revision" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "user_alerts" ADD COLUMN "comms_connection_id" UUID,
ADD COLUMN "mailbox_connection_id" UUID;

ALTER TABLE "user_alerts" ADD CONSTRAINT "user_alerts_comms_connection_id_fkey" FOREIGN KEY ("comms_connection_id") REFERENCES "comms_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;

ALTER TABLE "user_alerts" ADD CONSTRAINT "user_alerts_mailbox_connection_id_fkey" FOREIGN KEY ("mailbox_connection_id") REFERENCES "mailbox_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
