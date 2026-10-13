-- The continuation-expiry read: suspended runs whose recorded wait has passed
-- its `wait_expires_at` (`runWaitOpenSql`, docs/plans/2026-10-12-run-liveness-and-ownership.md, D3).
-- Partial on a deadline being set and the run still suspended.
--
-- CONCURRENTLY on the large, live `runs` table, alone in its migration.
-- Additive and unread by the previous release.
CREATE INDEX CONCURRENTLY "runs_wait_expires_at_idx"
  ON "runs" ("wait_expires_at")
  WHERE "wait_expires_at" IS NOT NULL
    AND "status" IN ('waiting_approval', 'waiting_input');
