-- A computer's folder-sync alerts (`packages/db/src/user-alerts.ts`, and the
-- cascade when the computer is removed): a lookup by `user_alerts.executor_id`,
-- the column `20261103100000_executor_folder_sync_alerts` added.
--
-- `user_alerts` takes a row for every direct mention and is never pruned, so
-- this builds CONCURRENTLY, alone in its migration because that cannot run
-- inside Prisma's migration transaction. Additive and unread by the previous
-- release: safe while it still serves.
--
-- IF NOT EXISTS because a development database that applied the folder-sync
-- branch before this index moved here already has it. A concurrent build that
-- fails leaves an INVALID index behind, which IF NOT EXISTS would then skip:
-- drop it (`DROP INDEX CONCURRENTLY user_alerts_executor_id_idx`) before
-- marking the failed migration rolled back and deploying again.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "user_alerts_executor_id_idx"
  ON "user_alerts" ("executor_id");
