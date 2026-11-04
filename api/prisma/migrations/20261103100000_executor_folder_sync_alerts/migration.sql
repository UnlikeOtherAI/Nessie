-- Folder sync alerts (docs/standards/folder-sync.md): a health transition of
-- a computer's sync, once per `health_revision`, and each conflict row the
-- daemon reported, once per row. The row names its computer so the bell can
-- revalidate it against the sync's live state; deleting the computer deletes
-- its alerts. Additive only.
--
-- `user_alerts` is written by every mention, so nothing here scans it under a
-- lock that blocks writers: the column is catalog-only, the foreign key is
-- added NOT VALID (it binds every new write at once) and
-- `20261104090200_user_alerts_executor_fk_validate` validates the existing
-- rows, all NULL, under a lock that blocks no reads or writes. The index is
-- built CONCURRENTLY in `20261104090100_user_alerts_executor_index`.
ALTER TYPE "UserAlertKind" ADD VALUE IF NOT EXISTS 'executor_folder_sync';

ALTER TABLE "user_alerts" ADD COLUMN "executor_id" UUID;

ALTER TABLE "user_alerts" ADD CONSTRAINT "user_alerts_executor_id_fkey" FOREIGN KEY ("executor_id") REFERENCES "executors"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
