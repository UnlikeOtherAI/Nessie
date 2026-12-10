-- The deferred conversation wake has a single occurrence, sponsored by the
-- verified human of its creating run. Ticket reminders have their own source.
CREATE FUNCTION conversation_reminder_delivery_current(candidate_delivery uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp SET jit = off AS $$
  SELECT EXISTS (
    SELECT 1 FROM agent_trigger_deliveries delivery
    JOIN agent_reminders reminder ON reminder.id = CASE WHEN pg_input_is_valid(delivery.dedupe_key, 'uuid')
      THEN delivery.dedupe_key::uuid END
      AND reminder.work_id IS NULL AND reminder.status = 'fired'
    JOIN agent_triggers rule ON rule.id = delivery.trigger_id AND rule.agent_id = reminder.agent_id
      AND rule.managed_source_key = 'agent-reminder:' || reminder.id::text AND rule.type = 'event'
      AND rule.enabled AND rule.status = 'active' AND rule.retired_at IS NULL
      AND rule.launch_revision = delivery.launch_revision
    JOIN threads thread ON thread.id = reminder.thread_id AND thread.id = rule.target_thread_id
      AND thread.channel_id = rule.target_channel_id
    JOIN channels channel ON channel.id = thread.channel_id AND channel.archived_at IS NULL
      AND channel.deleted_at IS NULL AND channel.system_channel_type IS NULL
    JOIN projects project ON project.id = channel.project_id
    JOIN teams team ON team.id = COALESCE(project.team_id, (
      SELECT anchor.id FROM teams anchor WHERE anchor.project_id = project.id AND NOT anchor.system_managed
      ORDER BY anchor.created_at, anchor.id LIMIT 1
    ))
    JOIN organizations org ON org.id = channel.organization_id AND org.id = project.organization_id
    JOIN agents agent ON agent.id = reminder.agent_id AND agent.organization_id = org.id AND agent.team_id = team.id
      AND agent.deleted_at IS NULL
    JOIN messages kickoff ON kickoff.id = CASE WHEN pg_input_is_valid(delivery.payload->>'messageId', 'uuid')
      THEN (delivery.payload->>'messageId')::uuid END AND kickoff.thread_id = thread.id
      AND kickoff.role = 'system' AND kickoff.metadata #>> '{agentReminder,reminderId}' = reminder.id::text
    JOIN runs parent ON parent.id = reminder.created_by_run_id AND parent.agent_id = agent.id
      AND parent.thread_id = thread.id
    JOIN independent_run_admission_receipts proof ON proof.run_id = parent.id AND proof.verified
    JOIN users person ON person.id = CASE WHEN pg_input_is_valid(reminder.authorization_origin #>> '{origin,userId}', 'uuid')
      THEN (reminder.authorization_origin #>> '{origin,userId}')::uuid END
    WHERE delivery.id = candidate_delivery AND delivery.source = 'agent.reminder' AND delivery.status = 'delivered'
      AND reminder.authorization_origin->>'kind' = 'human'
      AND parent.authorization_origin #> '{actionContext,authorizerOrigin}' = reminder.authorization_origin->'origin'
      AND reminder.authorization_origin #>> '{origin,organizationId}' = org.id::text
      AND reminder.authorization_origin #>> '{origin,teamId}' = team.id::text
      AND (agent.visibility <> 'private' OR agent.owner_user_id = person.id)
      AND EXISTS (SELECT 1 FROM agent_bindings binding WHERE binding.agent_id = agent.id
        AND binding.channel_id = channel.id AND binding.principal_user_id IS NULL)
      AND ((channel.type = 'standard' AND channel.visibility = 'public') OR EXISTS (
        SELECT 1 FROM channel_members member WHERE member.channel_id = channel.id AND member.user_id = person.id))
      AND ((org.external_org_id IS NULL AND person.uoa_sub IS NULL
          AND team.external_org_id IS NULL AND team.external_team_id IS NULL
          AND NOT (reminder.authorization_origin->'origin' ? 'uoaIdentity')
          AND EXISTS (SELECT 1 FROM organization_members member WHERE member.organization_id = org.id
            AND member.user_id = person.id AND member.deactivated_at IS NULL)
          AND EXISTS (SELECT 1 FROM team_members member WHERE member.team_id = team.id AND member.user_id = person.id))
        OR (org.external_org_id = reminder.authorization_origin #>> '{origin,uoaIdentity,organizationId}'
          AND team.external_org_id = org.external_org_id AND team.external_team_id = reminder.authorization_origin #>> '{origin,uoaIdentity,teamId}'
          AND person.uoa_sub = reminder.authorization_origin #>> '{origin,uoaIdentity,subject}'))
      AND delivery.payload = jsonb_build_object('reminderId', reminder.id, 'messageId', kickoff.id,
        'parentRunId', parent.id, 'organizationId', org.id, 'teamId', team.id,
        'responsibleUserId', person.id, 'responsibleSubject', COALESCE(person.uoa_sub, person.id::text))
  )
$$;

CREATE OR REPLACE FUNCTION launch_delivery_is_current(candidate_delivery uuid, expected_trigger uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp SET jit = off AS $$
  SELECT EXISTS (
    SELECT 1 FROM agent_trigger_deliveries d JOIN agent_triggers rule ON rule.id = d.trigger_id
    WHERE d.id = candidate_delivery AND (expected_trigger IS NULL OR rule.id = expected_trigger)
      AND d.launch_revision = rule.launch_revision AND (CASE WHEN d.source = 'agent.reminder'
        THEN conversation_reminder_delivery_current(d.id)
        ELSE (
        (d.source = 'explicit_human_start' AND rule.type = 'manual' AND d.status = 'delivered' AND CASE
          WHEN d.payload->>'kind' = 'conversation_message' AND d.payload ?| ARRAY['parentDeliveryId','parentTriggerId']
          THEN conversation_voice_parent_current((d.payload->>'parentDeliveryId')::uuid,
            (d.payload->>'parentTriggerId')::uuid, d.payload)
          ELSE true END)
        OR (d.source IS DISTINCT FROM 'explicit_human_start' AND d.status IN ('pending', 'delivered')
          AND rule.enabled AND (rule.status = 'active' OR (rule.status = 'paused' AND rule.next_run_at IS NULL
            AND rule.type IN ('scheduled', 'interval') AND d.source = 'scheduler')))
      ) END)
  )
$$;
