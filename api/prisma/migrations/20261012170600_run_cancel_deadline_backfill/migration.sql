-- Every Stop already requested on a still-active run gets the deadline it would
-- have been given (docs/plans/2026-10-12-run-liveness-and-ownership.md, D6):
-- `cancel_requested_at` + the Stop bound, 35 s (`RUN_STOP_DEADLINE_MS`,
-- `packages/db/src/run-recovery.ts`). For a run stuck since before this
-- release that deadline is long past, so recovery ends it as soon as it is
-- enabled.
--
-- `cancel_requested_at` is a `timestamp(3)` written in UTC by the Prisma
-- client; `AT TIME ZONE 'UTC'` reads it as that instant whatever the session's
-- time zone. The active-status predicate is `runs_active_created_at_idx`'s, so
-- this reads the runs in flight rather than the whole table, and takes only
-- their row locks: nothing else on `runs` waits for it.
UPDATE runs
SET cancel_deadline_at = (cancel_requested_at AT TIME ZONE 'UTC') + interval '35 seconds'
WHERE status IN ('pending', 'running', 'waiting_approval', 'waiting_input')
  AND cancel_requested_at IS NOT NULL
  AND cancel_deadline_at IS NULL;
