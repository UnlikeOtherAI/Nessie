-- The local owner of a room, including homes backed by a hidden system team.
-- Matches channelOwningTeamIdSql. Keep it limited to the typed task-set paths.
CREATE FUNCTION launch_task_set_room_team(room_id uuid)
RETURNS uuid LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
SELECT CASE WHEN room.system_channel_type = 'client_channel' AND room.project_id IS NULL
  THEN room.team_id
  ELSE COALESCE(project.team_id, (
    SELECT anchor.id FROM teams anchor WHERE anchor.project_id = project.id AND NOT anchor.system_managed
    ORDER BY anchor.created_at, anchor.id LIMIT 1
  )) END
FROM channels room LEFT JOIN projects project ON project.id = room.project_id
WHERE room.id = room_id;
$function$;

CREATE OR REPLACE FUNCTION launch_task_set_parent_is_authorized(
  set_id uuid, parent_id uuid, agent_id uuid, team_id uuid
) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.task_sets controller
    JOIN public.threads execution_thread ON execution_thread.id = controller.execution_thread_id
    JOIN public.channels target ON target.id = execution_thread.channel_id
    JOIN public.runs parent ON parent.id = $2 AND parent.agent_id = $3
    JOIN public.threads parent_thread ON parent_thread.id = parent.thread_id
    JOIN public.channels source ON source.id = parent_thread.channel_id
    CROSS JOIN public.independent_run_admission_fence fence
    WHERE controller.id = $1 AND target.organization_id = controller.organization_id
      AND source.organization_id = controller.organization_id
      AND launch_task_set_room_team(source.id) = $4 AND launch_task_set_room_team(target.id) = $4
      AND public.launch_run_has_evidence(parent.id, fence.cutoff)
      AND public.launch_run_contributors_current(parent.id)
  );
$$;

CREATE OR REPLACE FUNCTION launch_task_set_run_manual_delivery(
  candidate_run uuid, selected_org uuid, selected_team uuid, reader uuid
) RETURNS uuid LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
SELECT delivery.id
FROM runs run
JOIN threads thread ON thread.id = run.thread_id
JOIN channels channel ON channel.id = thread.channel_id
JOIN agent_trigger_deliveries delivery ON delivery.id = run.task_set_controller_delivery_id
JOIN agent_triggers trigger ON trigger.id = delivery.trigger_id AND trigger.type = 'manual'
JOIN task_sets controller ON controller.id = CASE WHEN delivery.payload->>'subjectId'
  ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  THEN (delivery.payload->>'subjectId')::uuid END
WHERE run.id = candidate_run AND channel.organization_id = selected_org
  AND launch_task_set_room_team(channel.id) = selected_team
  AND controller.organization_id = selected_org AND controller.owner_user_id = reader
  AND delivery.source = 'explicit_human_start' AND delivery.payload->>'actorId' = reader::text
  AND delivery.payload->>'organizationId' = selected_org::text AND delivery.payload->>'teamId' = selected_team::text
  AND EXISTS (
    SELECT 1 FROM audit_logs audit
    WHERE audit.organization_id = selected_org AND audit.resource_type = 'task_set'
      AND audit.resource_id = controller.id::text AND audit.outcome = 'success'
      AND audit.actor_type = 'user' AND audit.actor_id = reader::text
      AND audit.action IN ('task_set.start', 'task_set.resume', 'task_set.retry')
      AND delivery.payload->>'kind' = replace(audit.action, '.', '_')
      AND audit.metadata->>'triggerDeliveryId' = delivery.id::text
  )
  AND ((
    trigger.agent_id = run.agent_id AND EXISTS (
      SELECT 1 FROM task_set_attempts attempt
      JOIN task_set_items item ON item.id = attempt.item_id
      WHERE attempt.run_id = run.id AND item.task_set_id = controller.id
        AND attempt.input_snapshot->'processor' = delivery.payload->'processor'
        AND attempt.input_snapshot->'processorPin' = delivery.payload->'processorPin'
    )
  ) OR EXISTS (
    SELECT 1 FROM messages kickoff
    JOIN agent_mailbox_messages mail ON mail.id = CASE
      WHEN kickoff.client_message_id ~ '^mailbox:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
      THEN substring(kickoff.client_message_id FROM 9)::uuid END
    WHERE kickoff.id = run.trigger_message_id AND kickoff.thread_id = run.thread_id AND kickoff.role = 'system'
      AND mail.task_set_id = controller.id AND mail.task_set_controller_delivery_id = delivery.id
      AND mail.organization_id = selected_org AND mail.channel_id = channel.id
      AND mail.to_agent_id = run.agent_id AND mail.from_agent_id = trigger.agent_id
      AND mail.actor_type = 'user' AND mail.actor_id = reader
  ));
$function$;


-- Only receipts bound to an exact to-do kickoff may use the owning-team path.
-- Earlier writers used the kickoff ID as their manual receipt dedupe key.
CREATE FUNCTION launch_bound_todo_admission(
  candidate_agent uuid, candidate_actor text, candidate_message uuid, candidate_trigger uuid,
  candidate_delivery uuid, target_thread uuid, target_channel uuid, source_org uuid, owning_team uuid
) RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
SELECT COALESCE(
  trigger.agent_id = candidate_agent AND trigger.type = 'manual'
    AND launch_delivery_is_current(delivery.id, candidate_trigger)
    AND delivery.payload->>'actorId' = candidate_actor
    AND delivery.payload->>'organizationId' = source_org::text
    AND delivery.payload->>'teamId' = owning_team::text
    AND EXISTS (
      SELECT 1 FROM messages kickoff
      WHERE kickoff.id = candidate_message AND kickoff.thread_id = target_thread AND kickoff.role = 'system'
        AND delivery.payload->>'subjectId' = kickoff.metadata #>> '{todoKickoff,todoId}'
        AND CASE WHEN delivery.payload ? 'messageId'
          THEN delivery.payload->>'messageId' = kickoff.id::text
            AND delivery.payload->>'channelId' = target_channel::text
          ELSE delivery.dedupe_key = encode(digest(array_to_json(ARRAY[
            source_org::text, owning_team::text, candidate_actor, candidate_agent::text, NULL::text,
            'todo_run_now', delivery.payload->>'subjectId', kickoff.id::text
          ])::text, 'sha256'), 'hex')
        END
    ), false)
FROM agent_trigger_deliveries delivery
JOIN agent_triggers trigger ON trigger.id = delivery.trigger_id
WHERE delivery.id = candidate_delivery AND delivery.source = 'explicit_human_start'
  AND delivery.payload->>'kind' = 'todo_run_now';
$function$;

CREATE FUNCTION launch_task_set_room_mail_admission(
  candidate_agent uuid, candidate_actor text, candidate_message uuid, target_thread uuid,
  target_channel uuid, source_org uuid, owning_team uuid, admission_cutoff timestamptz
) RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
SELECT COALESCE(
  mail.to_agent_id = candidate_agent AND mail.organization_id = source_org
    AND mail.actor_type = 'user' AND mail.actor_id::text = candidate_actor
    AND mail.channel_id = target_channel AND (mail.thread_id IS NULL OR mail.thread_id = target_thread)
    AND controller.organization_id = source_org AND mail.actor_id = controller.owner_user_id
    AND launch_task_set_room_team(execution_thread.channel_id) = owning_team
    AND launch_task_set_is_authorized(controller.id, owning_team, admission_cutoff), false)
FROM messages kickoff
JOIN agent_mailbox_messages mail ON mail.id = CASE
  WHEN kickoff.client_message_id ~ '^mailbox:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
  THEN substring(kickoff.client_message_id FROM 9)::uuid END
JOIN task_sets controller ON controller.id = mail.task_set_id
JOIN threads execution_thread ON execution_thread.id = controller.execution_thread_id
WHERE kickoff.id = candidate_message AND kickoff.thread_id = target_thread AND kickoff.role = 'system';
$function$;
