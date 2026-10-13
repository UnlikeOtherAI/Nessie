-- The read behind "does this run still have a live run.execute job"
-- (`linkedRunJobLiveSql` in `packages/db/src/run-recovery.ts`): a lookup by
-- `queue_jobs.run_id`. Partial, so the history rows written before the link
-- existed and every other topic cost no entries.
--
-- `queue_jobs` has no retention and every enqueue writes it, so this builds
-- CONCURRENTLY. That cannot run inside Prisma's migration transaction when other
-- statements share the migration, hence a migration of its own. Additive and
-- unread by the previous release: safe while it still serves.
CREATE INDEX CONCURRENTLY "queue_jobs_run_id_idx"
  ON "queue_jobs" ("run_id")
  WHERE "run_id" IS NOT NULL;
