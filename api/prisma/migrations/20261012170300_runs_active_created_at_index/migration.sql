-- The recovery backstop's walk over active runs, oldest first
-- (docs/plans/2026-10-12-run-liveness-and-ownership.md, D3). Partial on the
-- four active statuses, so it holds only the runs in flight and a run leaves it
-- the moment it ends. `20261012170600_run_cancel_deadline_backfill` reads
-- through it too.
--
-- `runs` is large and live during ordinary rolling deploys: CONCURRENTLY, in a
-- migration of its own because it cannot share Prisma's migration transaction.
-- Additive and unread by the previous release.
CREATE INDEX CONCURRENTLY "runs_active_created_at_idx"
  ON "runs" ("created_at")
  WHERE "status" IN ('pending', 'running', 'waiting_approval', 'waiting_input');
