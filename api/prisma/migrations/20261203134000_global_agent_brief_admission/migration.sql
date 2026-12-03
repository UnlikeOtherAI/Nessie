-- Global agents live in a per-person DM under a hidden Team. Its channel-root
-- project owns the real selected team. Only a brief addressed to that exact
-- person and global agent can use this path.
CREATE FUNCTION launch_global_brief_admission(
  candidate_run uuid, candidate_agent uuid, candidate_actor text, candidate_message uuid,
  candidate_trigger uuid, candidate_delivery uuid, candidate_parent uuid,
  target_thread uuid, target_channel uuid, source_org uuid, admission_cutoff timestamptz
)
RETURNS boolean LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
DECLARE
  brief jsonb;
  request agent_handoff_requests%ROWTYPE;
  receipt_kind text;
  selected_team uuid;
BEGIN
  SELECT m.metadata INTO brief FROM messages m
    WHERE m.id = candidate_message AND m.thread_id = target_thread AND m.role = 'system';
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT h.* INTO request FROM agent_handoff_requests h WHERE h.brief_message_id = candidate_message;
  SELECT d.payload->>'kind' INTO receipt_kind FROM agent_trigger_deliveries d
    WHERE d.id = candidate_delivery AND d.source = 'explicit_human_start';
  IF request.id IS NULL
     AND NOT (COALESCE(brief, '{}') ?| ARRAY['originRunId', 'globalAgentDraft', 'projectManagerBoard'])
     AND COALESCE(receipt_kind, '') NOT IN ('designer_draft', 'board_project_manager') THEN
    RETURN NULL;
  END IF;

  -- A physical restart or continuation reuses its parent's proof and input.
  IF EXISTS (SELECT 1 FROM runs r JOIN runs p ON p.id = candidate_parent
    WHERE r.id = candidate_run AND candidate_parent IN (r.restart_of_run_id, r.continuation_of_run_id)
      AND p.thread_id = target_thread AND p.agent_id = candidate_agent) THEN
    RETURN NULL;
  END IF;

  SELECT root.team_id INTO selected_team FROM threads t
  JOIN channels c ON c.id = t.channel_id
  JOIN teams container ON container.id = c.team_id AND container.system_managed
  JOIN projects root ON root.id = container.project_id AND root.id = c.project_id AND root.channel_root
  JOIN agent_bindings binding ON binding.channel_id = c.id AND binding.agent_id = candidate_agent
  JOIN agents agent ON agent.id = binding.agent_id AND agent.organization_id = source_org AND agent.system_managed
  JOIN channel_members member ON member.channel_id = c.id AND member.user_id::text = candidate_actor
  WHERE t.id = target_thread AND c.id = target_channel AND c.system_channel_type = 'system_agent'
    AND c.type = 'dm' AND c.visibility = 'private' AND c.deleted_at IS NULL AND c.archived_at IS NULL
    AND root.organization_id = source_org AND c.organization_id = source_org
    AND c.dm_key = 'gagent:' || agent.system_slug || ':' || source_org || ':' || candidate_actor || ':' || root.team_id
    AND (request.id IS NULL OR request.target_slug = agent.system_slug);
  IF selected_team IS NULL THEN RETURN false; END IF;

  IF request.id IS NOT NULL THEN
    RETURN EXISTS (SELECT 1 FROM runs parent
      JOIN threads pt ON pt.id = parent.thread_id JOIN channels pc ON pc.id = pt.channel_id
      JOIN teams source_container ON source_container.id = pc.team_id
      LEFT JOIN projects source_root ON source_root.id = source_container.project_id AND source_root.id = pc.project_id
        AND source_root.channel_root AND source_container.system_managed AND source_root.organization_id = source_org
      WHERE request.organization_id = source_org AND request.requested_by_user_id::text = candidate_actor
        AND request.destination_channel_id = target_channel AND request.destination_thread_id = target_thread
        AND request.target_agent_id = candidate_agent AND request.origin_run_id = candidate_parent
        AND parent.id = candidate_parent AND parent.id IS DISTINCT FROM candidate_run
        AND parent.agent_id = request.from_agent_id
        AND pc.organization_id = source_org AND COALESCE(source_root.team_id, pc.team_id) = selected_team
        AND launch_run_has_evidence(parent.id, admission_cutoff) AND launch_run_contributors_current(parent.id));
  END IF;

  IF receipt_kind IN ('designer_draft', 'board_project_manager') THEN
    -- The existing manual-receipt predicate also binds the actor, kind, subject
    -- and kickoff. No unrelated parent can substitute for that receipt.
    RETURN launch_origin_is_admitted(candidate_run, candidate_agent, NULL, candidate_actor,
      candidate_message, candidate_trigger, candidate_delivery, NULL,
      target_thread, target_channel, source_org, selected_team, admission_cutoff);
  END IF;
  RETURN false;
END;
$function$;
