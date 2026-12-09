-- Finance is editable agent guidance; ordinary authorization remains in force.
DROP TRIGGER "agents_financial_boundary_one_way" ON "agents";
DROP FUNCTION "nessie_refuse_lowering_financial_boundary"();
ALTER TABLE "agents" DROP COLUMN "financial_boundary";
ALTER TABLE "runs" DROP COLUMN "financial_boundary";
ALTER TABLE "run_thread_pending_messages" DROP COLUMN "financial_boundary";
ALTER TABLE "agent_mailbox_messages" DROP COLUMN "financial_boundary";
DROP TYPE "FinancialBoundary";

-- Remove only false defaults introduced by the historical system CFO blueprint.
-- Explicit true grants, unrelated policy keys and all other agents are preserved.
UPDATE "agents" AS agent
SET "tool_policy" = (
  SELECT COALESCE(jsonb_object_agg(entry.key, entry.value), '{}'::jsonb)
  FROM jsonb_each(agent."tool_policy") AS entry
  WHERE NOT (entry.value = 'false'::jsonb AND entry.key IN (
    'workflow_transform_preview',
    'workflow_list',
    'workflow_create',
    'workflow_update',
    'workflow_install',
    'workflow_preview',
    'workflow_run',
    'workflow_run_status',
    'executor_list',
    'executor_inspect',
    'executor_pair',
    'executor_pause',
    'executor_drain',
    'executor_revoke',
    'executor_descriptor_review_prepare',
    'executor_agent_access_prepare',
    'executor_agent_grant_prepare',
    'executor_private_assignment_prepare',
    'executor_workspace_promotion_prepare',
    'task_set_processors',
    'task_set_list',
    'task_set_read',
    'task_set_items',
    'task_set_item_read',
    'task_set_create',
    'task_set_update',
    'task_set_add_items',
    'task_set_update_item',
    'task_set_control'
  ))
)
WHERE agent."system_managed" = true AND agent."system_slug" = 'cfo'
  AND jsonb_typeof(agent."tool_policy") = 'object';

DELETE FROM "scoped_settings"
WHERE "key" = 'browser.draftsOnlyBlockedSites';
