-- Run liveness, queue dispositions (docs/plans/2026-10-12-run-liveness-and-ownership.md, D4).
--
-- `queue_jobs.defer_reason` is the reason of the wait a deferred job is in;
-- with `defer_expires_at` (20261012170000_queue_job_run_link) it says which
-- wait the deadline belongs to. A later deferral for the same reason keeps the
-- deadline, one for another reason starts a wait of its own. It cannot live in
-- `error_message`: a drain or a failure between two deferrals rewrites that,
-- and the wait would then restart its deadline on every deploy.
--
-- Deploy-compatible with the release still serving: nullable with no default
-- (a catalog-only change), and the previous generated client never selects it.
-- `lock_timeout` bounds the ACCESS EXCLUSIVE lock request, as in the run-link
-- migration, so a long transaction on `queue_jobs` fails this quickly instead
-- of queueing every claim and enqueue behind it.
SET LOCAL lock_timeout = '5s';

ALTER TABLE queue_jobs ADD COLUMN defer_reason text;
