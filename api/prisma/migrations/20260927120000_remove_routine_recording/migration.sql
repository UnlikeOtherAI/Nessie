-- Retire opt-in demonstration recording and its workflow-draft provenance.
-- Keep installed workflows; an unadopted recording draft cannot be installed
-- and has no independent purpose once the recording workflow is removed.
DELETE FROM "queue_jobs" WHERE "topic" = 'demonstration.generalize';

DELETE FROM "tool_registry_entries"
WHERE "builtin" = true AND "tool_id" IN ('demonstration_start', 'demonstration_stop');

-- A separately installed tool may use the same id in another scope. Keep its
-- agent policy entry if so; only erase keys that belonged solely to recording.
UPDATE "agents" AS agent
SET "tool_policy" = agent."tool_policy" - ARRAY(
  SELECT retired."tool_id"
  FROM (VALUES ('demonstration_start'), ('demonstration_stop')) AS retired("tool_id")
  WHERE NOT EXISTS (
    SELECT 1 FROM "tool_registry_entries" AS entry
    WHERE entry."tool_id" = retired."tool_id"
      AND entry."builtin" = false
      AND (entry."organization_id" IS NULL OR entry."organization_id" = agent."organization_id")
  )
)
WHERE jsonb_typeof(agent."tool_policy") = 'object';

UPDATE "approval_requests"
SET "status" = 'expired'::"ApprovalStatus"
WHERE "action" = 'workflow.template.adopt' AND "status" = 'pending'::"ApprovalStatus";

DELETE FROM "workflow_templates" AS template
WHERE template."source" = 'demonstration'::"WorkflowTemplateSource"
  AND template."adopted_at" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "workflow_installations" AS installation
    WHERE installation."workflow_template_id" = template."id"
  );

ALTER TABLE "workflow_templates"
  DROP COLUMN "demonstration_id",
  DROP COLUMN "adopted_at",
  DROP COLUMN "source";

DROP TABLE "demonstration_steps";
DROP TABLE "demonstrations";
DROP TYPE "DemonstrationStatus";
DROP TYPE "WorkflowTemplateSource";
