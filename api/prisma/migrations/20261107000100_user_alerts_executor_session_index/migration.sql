-- A coding session's alerts (`packages/db/src/user-alerts.ts`, and the cascade
-- when a session row goes): a lookup by the pair
-- `20261107000000_executor_live_sessions` added.
--
-- `user_alerts` takes a row for every direct mention and is never pruned, so
-- this builds CONCURRENTLY, alone in its migration because that cannot run
-- inside Prisma's migration transaction. Additive and unread by the previous
-- release. A concurrent build that fails leaves an INVALID index behind, which
-- IF NOT EXISTS would then skip: drop it (`DROP INDEX CONCURRENTLY
-- user_alerts_executor_session_idx`) before marking the failed migration
-- rolled back and deploying again.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "user_alerts_executor_session_idx"
  ON "user_alerts" ("executor_id", "executor_session_id");
