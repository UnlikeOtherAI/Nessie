-- An accepted handoff survives the end of its call. Its original device,
-- conversation and realtime Trigger must still authorize agent work.
CREATE FUNCTION conversation_voice_parent_current(parent_id uuid, parent_trigger uuid, chat jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public SET jit = off AS $$
  SELECT EXISTS (
    SELECT 1 FROM voice_sessions call
    JOIN voice_installations device ON device.id = call.installation_id AND device.user_id = call.user_id
      AND device.organization_id = call.organization_id AND device.revoked_at IS NULL
    JOIN agent_trigger_deliveries d ON d.id = call.id AND d.source = 'realtime_voice'
      AND d.dedupe_key = call.id::text AND d.status = 'delivered'
    JOIN agent_triggers rule ON rule.id = d.trigger_id AND rule.id = parent_trigger AND rule.agent_id = call.agent_id
      AND rule.type = 'event' AND rule.enabled AND rule.status = 'active' AND rule.retired_at IS NULL
      AND rule.launch_revision = d.launch_revision
    JOIN threads thread ON thread.id = call.thread_id AND thread.channel_id = call.channel_id
    JOIN channels c ON c.id = call.channel_id AND c.organization_id = call.organization_id
      AND c.archived_at IS NULL AND c.deleted_at IS NULL
    JOIN teams team ON team.id = c.team_id
    JOIN organizations org ON org.id = call.organization_id
    JOIN users person ON person.id = call.user_id
    WHERE call.id = parent_id AND chat->>'actorId' = call.user_id::text
      AND chat->>'organizationId' = org.id::text AND chat->>'teamId' = team.id::text
      AND chat->>'channelId' = c.id::text AND chat->>'threadId' = thread.id::text
      AND (chat->>'uoaSubject') IS NOT DISTINCT FROM call.uoa_subject
      AND ((org.external_org_id IS NOT NULL AND org.external_org_id = call.uoa_organization_id
        AND team.external_team_id = call.uoa_team_id AND person.uoa_sub = call.uoa_subject)
        OR (org.external_org_id IS NULL AND person.uoa_sub IS NULL AND call.uoa_subject IS NULL
          AND EXISTS (SELECT 1 FROM organization_members om WHERE om.organization_id = org.id
            AND om.user_id = person.id AND om.deactivated_at IS NULL)
          AND EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = team.id AND tm.user_id = person.id)))
      AND ((c.type = 'standard' AND c.system_channel_type IS NULL AND c.visibility = 'public') OR EXISTS (
        SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = person.id))
      AND EXISTS (SELECT 1 FROM agent_bindings b WHERE b.channel_id = c.id AND b.agent_id = call.agent_id
        AND (b.principal_user_id IS NULL OR b.principal_user_id = person.id))
      AND rule.managed_source_key = 'interactive:' || encode(sha256(convert_to(array_to_json(ARRAY[
        'realtime_voice', call.agent_id::text, org.id::text, team.id::text, person.id::text])::text, 'UTF8')), 'hex')
      AND d.payload = jsonb_build_object('responsibleUserId', person.id, 'effectiveActorId', person.id,
        'responsibleSubject', COALESCE(call.uoa_subject, person.id::text), 'organizationId', org.id,
        'teamId', team.id, 'standingAuthorizationId', NULL, 'invokingSubject', NULL,
        'scopeDigest', encode(sha256(convert_to(array_to_json(ARRAY[c.id::text, thread.id::text,
          device.id::text, call.uoa_organization_id, call.uoa_team_id])::text, 'UTF8')), 'hex'))
  )
$$;

-- Every reader of current contributors, including a retry, a drained batch,
-- a steer or a descendant, rechecks the same voice parent after queue retention.
CREATE OR REPLACE FUNCTION launch_delivery_is_current(candidate_delivery uuid, expected_trigger uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp SET jit = off AS $$
  SELECT EXISTS (
    SELECT 1 FROM agent_trigger_deliveries d JOIN agent_triggers rule ON rule.id = d.trigger_id
    WHERE d.id = candidate_delivery AND (expected_trigger IS NULL OR rule.id = expected_trigger)
      AND d.launch_revision = rule.launch_revision AND (
        (d.source = 'explicit_human_start' AND rule.type = 'manual' AND d.status = 'delivered' AND CASE
          WHEN d.payload->>'kind' = 'conversation_message' AND d.payload ?| ARRAY['parentDeliveryId','parentTriggerId']
          THEN conversation_voice_parent_current((d.payload->>'parentDeliveryId')::uuid,
            (d.payload->>'parentTriggerId')::uuid, d.payload)
          ELSE true END)
        OR (d.source IS DISTINCT FROM 'explicit_human_start' AND d.status IN ('pending', 'delivered')
          AND rule.enabled AND (rule.status = 'active' OR (rule.status = 'paused' AND rule.next_run_at IS NULL
            AND rule.type IN ('scheduled', 'interval') AND d.source = 'scheduler')))
      )
  )
$$;

CREATE FUNCTION retain_conversation_voice_parent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.trigger_delivery_ids := ARRAY(
    SELECT DISTINCT id FROM (
      SELECT unnest(NEW.trigger_delivery_ids) AS id UNION ALL
      SELECT (d.payload->>'parentDeliveryId')::uuid FROM agent_trigger_deliveries d
      WHERE d.id = ANY(NEW.trigger_delivery_ids) AND d.source = 'explicit_human_start'
        AND d.payload->>'kind' = 'conversation_message' AND d.payload->>'parentDeliveryId' IS NOT NULL
    ) contributors
  );
  RETURN NEW;
END $$;

CREATE TRIGGER retain_conversation_voice_parent
BEFORE INSERT OR UPDATE OF trigger_delivery_ids ON independent_run_admission_receipts
FOR EACH ROW EXECUTE FUNCTION retain_conversation_voice_parent();
