-- Only the placing owner's verified request can populate this reference.
ALTER TABLE agent_bindings ADD COLUMN placement_authorizer jsonb;

-- A placement is a particular owner's act. Reauthorization requires a new
-- binding ID so queued messages cannot acquire a replacement authority.
CREATE FUNCTION preserve_pa_placement_authorizer() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.placement_authorizer IS DISTINCT FROM NEW.placement_authorizer OR
    (OLD.placement_authorizer IS NOT NULL AND
      (OLD.id, OLD.channel_id, OLD.agent_id, OLD.principal_user_id) IS DISTINCT FROM
      (NEW.id, NEW.channel_id, NEW.agent_id, NEW.principal_user_id)) THEN
    RAISE EXCEPTION 'The placement authority is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER preserve_pa_placement_authorizer
BEFORE UPDATE OF placement_authorizer, id, channel_id, agent_id, principal_user_id ON agent_bindings
FOR EACH ROW EXECUTE FUNCTION preserve_pa_placement_authorizer();

-- Removing and re-adding the owner creates a different binding. Neither a new
-- placement nor a later login can stand in for either source of an admitted turn.
CREATE FUNCTION conversation_presence_current(chat jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM agent_bindings b JOIN channels c ON c.id = b.channel_id
    JOIN agents a ON a.id = b.agent_id AND a.organization_id = c.organization_id
    JOIN organizations org ON org.id = c.organization_id
    JOIN teams team ON team.id = launch_task_set_room_team(c.id)
    WHERE b.id = CASE WHEN pg_input_is_valid(chat->>'presenceBindingId', 'uuid') THEN (chat->>'presenceBindingId')::uuid END
      AND b.channel_id::text = chat->>'channelId'
      AND b.principal_user_id::text = chat->>'principalUserId' AND a.system_managed
      AND a.agent_kind = 'personal_assistant' AND a.deleted_at IS NULL AND c.system_channel_type IS NULL
      AND c.archived_at IS NULL AND c.deleted_at IS NULL AND NOT c.admin_only_posting
      AND team.id::text = chat->>'teamId' AND org.id::text = chat->>'organizationId'
      AND b.placement_authorizer IS NOT NULL AND chat->'requesterOrigin' IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM (VALUES (chat->'requesterOrigin', chat->>'actorId'),
          (b.placement_authorizer, b.principal_user_id::text)) AS source(origin, person)
        WHERE NOT EXISTS (
          SELECT 1 FROM users u JOIN channel_members cm ON cm.user_id = u.id AND cm.channel_id = c.id
          WHERE u.id::text = source.person AND source.origin #>> '{actor,actorId}' = source.person
            AND source.origin #>> '{actor,actorType}' = 'user'
            AND source.origin #>> '{tenant,organizationId}' = org.id::text
            AND source.origin #>> '{tenant,teamId}' = team.id::text AND (
              (org.external_org_id IS NULL AND u.uoa_sub IS NULL AND team.external_org_id IS NULL AND team.external_team_id IS NULL
                AND source.origin #> '{actionContext,uoaIdentity}' IS NULL
                AND EXISTS (SELECT 1 FROM organization_members om WHERE om.organization_id = org.id
                  AND om.user_id = u.id AND om.deactivated_at IS NULL)
                AND EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = team.id AND tm.user_id = u.id))
              OR (u.uoa_sub = source.origin #>> '{actionContext,uoaIdentity,subject}'
                AND team.external_org_id = org.external_org_id
                AND org.external_org_id = source.origin #>> '{actionContext,uoaIdentity,organizationId}'
                AND team.external_team_id = source.origin #>> '{actionContext,uoaIdentity,teamId}'
                AND EXISTS (SELECT 1 FROM uoa_assurance_credentials proof
                  WHERE proof.id::text = source.origin #>> '{actionContext,uoaIdentity,assuranceCredentialId}'
                    AND proof.subject = u.uoa_sub AND proof.token_version::text = source.origin #>> '{actionContext,uoaIdentity,tokenVersion}'
                    AND proof.revoked_at IS NULL AND proof.expires_at > statement_timestamp()
                    AND ((proof.kind = 'agent_grant' AND proof.all_teams)
                      OR (proof.organization_id = org.external_org_id AND proof.team_id = team.external_team_id))))
            )
        )
      )
  )
$$;

CREATE OR REPLACE FUNCTION launch_delivery_is_current(candidate_delivery uuid, expected_trigger uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp SET jit = off AS $$
  SELECT EXISTS (
    SELECT 1 FROM agent_trigger_deliveries d JOIN agent_triggers rule ON rule.id = d.trigger_id
    WHERE d.id = candidate_delivery AND (expected_trigger IS NULL OR rule.id = expected_trigger)
      AND (d.source IS DISTINCT FROM 'explicit_human_start' OR NOT d.payload ? 'presenceBindingId'
        OR conversation_presence_current(d.payload))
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
