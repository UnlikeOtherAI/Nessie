ALTER TABLE "ticket_comment_publications" ADD COLUMN "source_id" UUID;
-- This feature was not callable before this checkpoint; keep any abandoned staging
-- record cleanupable while deriving its source from the already pinned canonical task.
UPDATE "ticket_comment_publications" AS publication SET "source_id" = link."source_id"
FROM "task_external_links" AS link WHERE publication."task_id" = link."task_id";
ALTER TABLE "ticket_comment_publications" ALTER COLUMN "source_id" SET NOT NULL;
CREATE INDEX "ticket_comment_publications_organization_id_task_id_state_idx" ON "ticket_comment_publications"("organization_id", "task_id", "state");
CREATE INDEX "ticket_comment_publications_organization_id_source_id_state_idx" ON "ticket_comment_publications"("organization_id", "source_id", "state");
