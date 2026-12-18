ALTER TABLE "knowledge_page_versions"
  ADD COLUMN "draft_revision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "superseded_draft" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "draft_pinned" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "knowledge_page_versions_page_version_revision_key"
  ON "knowledge_page_versions" ("page_id", "version_number", "draft_revision");

DROP INDEX "knowledge_page_versions_page_version_key";
