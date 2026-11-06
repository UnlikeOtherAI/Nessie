-- Validate the foreign key `20261107000000_executor_live_sessions` added NOT
-- VALID. It already binds every write; this proves the existing rows (whose
-- `executor_session_id` is NULL) satisfy it. VALIDATE CONSTRAINT scans
-- `user_alerts` under SHARE UPDATE EXCLUSIVE, which blocks no reads or
-- writes, and is unread by the previous release.
ALTER TABLE "user_alerts" VALIDATE CONSTRAINT "user_alerts_executor_session_fkey";
