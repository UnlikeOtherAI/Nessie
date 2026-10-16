-- Global and sparse-project Latest reads share this active-page recency range.
-- Project-only reads retain the existing project-leading index. Prisma cannot
-- express this partial predicate. Additive and safe for the previous release;
-- CONCURRENTLY must remain the only statement in its own migration.
CREATE INDEX CONCURRENTLY "knowledge_pages_active_updated_idx"
  ON "knowledge_pages" ("organization_id", "updated_at" DESC, "id" DESC)
  WHERE "deleted_at" IS NULL
    AND "status" <> 'archived'::"KnowledgePageStatus"
    AND "kind" <> 'folder'::"KnowledgePageKind";
