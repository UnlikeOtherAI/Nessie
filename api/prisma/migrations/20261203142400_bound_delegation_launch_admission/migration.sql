-- Bound the delegated launch proof to its persisted target and avoid planning its joins for ordinary launches.
CREATE FUNCTION launch_delegation_origin_is_admitted(
  candidate_run uuid, assignment_id uuid, admission_cutoff timestamptz
)
RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
SELECT EXISTS (
    SELECT 1 FROM agent_delegations delegation
    JOIN runs r ON r.id = delegation.target_run_id AND r.id = candidate_run
      AND r.delegation_invocation_id = delegation.id
    JOIN threads destination ON destination.id = r.thread_id
    JOIN channels c ON c.id = destination.channel_id
    JOIN runs parent ON parent.id = delegation.parent_run_id
    JOIN threads parent_thread ON parent_thread.id = parent.thread_id
    JOIN channels parent_channel ON parent_channel.id = parent_thread.channel_id
    JOIN messages brief ON brief.id = r.trigger_message_id AND brief.thread_id = r.thread_id
    JOIN agents target ON target.id = r.agent_id AND target.organization_id = c.organization_id
    WHERE delegation.id = assignment_id AND parent.id <> r.id
      AND delegation.target_run_id = r.id AND delegation.target_agent_id = r.agent_id
      AND delegation.coordinator_agent_id = parent.agent_id AND delegation.return_thread_id = parent.thread_id
      AND delegation.organization_id = c.organization_id AND parent_channel.organization_id = c.organization_id
      AND launch_task_set_room_team(parent_channel.id) = launch_task_set_room_team(c.id)
      AND brief.role = 'system' AND brief.client_message_id = 'delegation-brief:' || delegation.id::text
      AND (c.system_channel_type IS DISTINCT FROM 'system_agent' OR (
        delegation.kind IN ('lead', 'design') AND target.system_managed AND c.type = 'dm'
        AND c.visibility = 'private' AND c.deleted_at IS NULL AND c.archived_at IS NULL
        AND c.dm_key = 'gagent:' || target.system_slug || ':' || c.organization_id::text
          || ':' || delegation.requesting_user_id::text || ':' || launch_task_set_room_team(c.id)::text
        AND EXISTS (SELECT 1 FROM agent_bindings binding WHERE binding.agent_id = target.id AND binding.channel_id = c.id)
        AND EXISTS (SELECT 1 FROM channel_members member WHERE member.channel_id = c.id
          AND member.user_id = delegation.requesting_user_id)
      ))
      AND launch_run_has_evidence(parent.id, admission_cutoff) AND launch_run_contributors_current(parent.id)
  );
$function$;
