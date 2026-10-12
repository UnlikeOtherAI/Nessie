-- A number application's provider decision reaches the person who submitted it
-- (docs/standards/user-alerts.md, "SMS application decisions").
--
-- `sms_application_decision` is a bell row written once per application and
-- decision (`sms-application-decision:<application>:<status>` in the existing
-- `(user_id, event_key)` deduplication). Like `agent_store`, it is written in
-- the deploy that adds it: no realtime frame carries it, and a replica of the
-- previous build selects bell rows only through its own `visibleUserAlertWhere`,
-- which has no arm for it. Nothing below uses the new value, so the rest may
-- share this migration's transaction.
ALTER TYPE "UserAlertKind" ADD VALUE IF NOT EXISTS 'sms_application_decision';

-- The application a decision row is about, so the bell revalidates it on every
-- read; deleting the application deletes the row.
ALTER TABLE "user_alerts" ADD COLUMN "sms_application_id" UUID;

ALTER TABLE "user_alerts"
  ADD CONSTRAINT "user_alerts_sms_application_id_fkey"
  FOREIGN KEY ("sms_application_id") REFERENCES "sms_applications"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "user_alerts_sms_application_id_idx" ON "user_alerts"("sms_application_id");
