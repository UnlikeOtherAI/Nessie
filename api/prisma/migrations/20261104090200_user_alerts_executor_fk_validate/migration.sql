-- Validate the foreign key `20261103100000_executor_folder_sync_alerts` added
-- NOT VALID. It already binds every write; this proves the existing rows (whose
-- `executor_id` is NULL) satisfy it. VALIDATE CONSTRAINT scans `user_alerts`
-- under SHARE UPDATE EXCLUSIVE, which blocks no reads or writes, and is unread
-- by the previous release. On a database where the key was added valid it
-- changes nothing.
ALTER TABLE "user_alerts" VALIDATE CONSTRAINT "user_alerts_executor_id_fkey";
