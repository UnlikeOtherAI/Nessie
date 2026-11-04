-- Which pages one archive operation took (`restoreArchivedPage`, the
-- folder-sync purge sweep): a lookup by `knowledge_pages.archive_operation_id`,
-- the column `20261103090000_executor_folder_sync` added.
--
-- `knowledge_pages` holds every document of every team and is written by
-- every save, so this builds CONCURRENTLY. That cannot run inside Prisma's
-- migration transaction when other statements share the migration, hence a
-- migration of its own. Additive and unread by the previous release: safe
-- while it still serves.
--
-- IF NOT EXISTS because a development database that applied the folder-sync
-- branch before this index moved here already has it. A concurrent build that
-- fails leaves an INVALID index behind, which IF NOT EXISTS would then skip:
-- drop it (`DROP INDEX CONCURRENTLY knowledge_pages_archive_operation_id_idx`)
-- before marking the failed migration rolled back and deploying again.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "knowledge_pages_archive_operation_id_idx"
  ON "knowledge_pages" ("archive_operation_id");
