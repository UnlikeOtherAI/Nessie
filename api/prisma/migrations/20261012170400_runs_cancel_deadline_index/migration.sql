-- The Stop watchdog's read: active runs whose `cancel_deadline_at` has passed
-- (`runCancelDeadlinePassedSql`, docs/plans/2026-10-12-run-liveness-and-ownership.md, I7).
-- Partial on a deadline being set and the run still active, so it holds only
-- runs a Stop is still ending.
--
-- CONCURRENTLY on the large, live `runs` table, alone in its migration.
-- Additive and unread by the previous release.
CREATE INDEX CONCURRENTLY "runs_cancel_deadline_at_idx"
  ON "runs" ("cancel_deadline_at")
  WHERE "cancel_deadline_at" IS NOT NULL
    AND "status" IN ('pending', 'running', 'waiting_approval', 'waiting_input');
