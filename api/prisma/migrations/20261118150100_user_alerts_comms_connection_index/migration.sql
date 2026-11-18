-- A connection's health alerts (`packages/db/src/user-alerts.ts`, and the
-- cascade when the connection is removed): a lookup by
-- `user_alerts.comms_connection_id`, the column `20261118150000_connection_health`
-- added. CONCURRENTLY, alone in its migration, because `user_alerts` takes a
-- row for every direct mention; that cannot run inside Prisma's migration
-- transaction. A concurrent build that fails leaves an INVALID index, which
-- IF NOT EXISTS would then skip: drop it before deploying again.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "user_alerts_comms_connection_id_idx"
  ON "user_alerts" ("comms_connection_id");
