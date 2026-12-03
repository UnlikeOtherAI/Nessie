BEGIN;

-- A shared mailbox rule still carries its installer for execution. The mailbox's
-- team owns its receipt, and reads still require the team's current mailbox grant.
-- Sharing a private mailbox creates a different connection ID.
CREATE FUNCTION agent_trigger_routes_shared_mailbox(trigger_type "AgentTriggerType", agent_id UUID, config JSONB)
RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
  SELECT $1 = 'event'
    AND $3#>>'{mailboxRouting,source}' = 'mailbox'
    AND EXISTS (
      SELECT 1
      FROM mailbox_connections AS mailbox
      JOIN agents AS agent ON agent.id = $2 AND agent.organization_id = mailbox.organization_id
      WHERE mailbox.id = CASE
        WHEN ($3#>>'{mailboxRouting,accountId}') ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
        THEN ($3#>>'{mailboxRouting,accountId}')::uuid
      END
        AND mailbox.owner_user_id IS NULL
        AND mailbox.team_id::text = lower($3#>>'{mailboxRouting,teamId}')
        AND NOT mailbox.clients_only
    );
$$;

CREATE OR REPLACE FUNCTION agent_trigger_history_audience(trigger_type "AgentTriggerType", agent_id UUID, config JSONB)
RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT CASE
    WHEN agent_id IS NULL OR (trigger_type = 'webhook' AND config->>'sentry' IS NOT NULL) THEN 'team'
    WHEN config->>'createdByUserId' IS NULL AND config->>'launchOrigin' IS NULL THEN 'team'
    WHEN jsonb_typeof(config->'createdByUserId') = 'string'
      AND config->>'createdByUserId' ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
      THEN CASE WHEN agent_trigger_routes_shared_mailbox(trigger_type, agent_id, config) THEN 'team'
        ELSE lower(config->>'createdByUserId') END
    ELSE NULL
  END;
$$;

-- Repair only receipts stamped to the installer at the rule's recorded visibility revision.
-- Unproven receipts and private/provider mailbox receipts keep their existing audience.
ALTER TABLE agent_trigger_deliveries DISABLE TRIGGER agent_trigger_delivery_history_audience;

UPDATE agent_trigger_deliveries AS delivery
SET history_audience = 'team'
FROM agent_triggers AS rule
WHERE delivery.trigger_id = rule.id
  AND delivery.history_audience = lower(rule.config->>'createdByUserId')
  AND delivery.visibility_revision::text IS NOT DISTINCT FROM (rule.config->>'visibilityRevision')
  AND agent_trigger_routes_shared_mailbox(rule.type, rule.agent_id, rule.config);

ALTER TABLE agent_trigger_deliveries ENABLE TRIGGER agent_trigger_delivery_history_audience;

COMMIT;
