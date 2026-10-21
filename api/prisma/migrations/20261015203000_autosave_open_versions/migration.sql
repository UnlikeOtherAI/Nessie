-- The version an autosaving editor is still writing into. A person's later
-- saves collapse into it until it is sealed (Publish, leaving the editor,
-- naming a version, leaving dashboard edit mode) or ten quiet minutes pass.
-- Nullable and without a default: every existing page and dashboard starts
-- sealed, which is exactly the behaviour before this column existed.
ALTER TABLE "knowledge_pages" ADD COLUMN "open_version_id" UUID;
ALTER TABLE "dashboards" ADD COLUMN "open_version_id" UUID;
