-- Folder sync alerts (docs/standards/folder-sync.md): a health transition of
-- a computer's sync, once per `health_revision`, and each conflict row the
-- daemon reported, once per row. The row names its computer so the bell can
-- revalidate it against the sync's live state; deleting the computer deletes
-- its alerts. Additive only.
ALTER TYPE "UserAlertKind" ADD VALUE IF NOT EXISTS 'executor_folder_sync';

ALTER TABLE "user_alerts" ADD COLUMN "executor_id" UUID;

CREATE INDEX "user_alerts_executor_id_idx" ON "user_alerts"("executor_id");

ALTER TABLE "user_alerts" ADD CONSTRAINT "user_alerts_executor_id_fkey" FOREIGN KEY ("executor_id") REFERENCES "executors"("id") ON DELETE CASCADE ON UPDATE CASCADE;
