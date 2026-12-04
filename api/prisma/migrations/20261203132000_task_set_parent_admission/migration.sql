CREATE FUNCTION launch_task_set_parent_is_authorized(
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
      AND source.organization_id = controller.organization_id AND source.team_id = $4 AND target.team_id = $4
      AND public.launch_run_has_evidence(parent.id, fence.cutoff)
      AND public.launch_run_contributors_current(parent.id)
  );
$$;

CREATE FUNCTION launch_task_set_latest_authorization(candidate_set uuid, candidate_org uuid)
RETURNS uuid LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
SELECT audit.id FROM audit_logs audit
WHERE audit.organization_id = candidate_org AND audit.resource_type = 'task_set'
  AND audit.resource_id = candidate_set::text AND audit.outcome = 'success'
  AND audit.action IN ('task_set.start', 'task_set.resume', 'task_set.retry')
ORDER BY CASE WHEN jsonb_typeof(audit.metadata->'launchRevision') = 'number'
  THEN (audit.metadata->>'launchRevision')::numeric END DESC NULLS LAST,
  audit.created_at DESC, audit.id DESC
LIMIT 1;
$function$;

CREATE FUNCTION launch_task_set_parent_run(candidate_set uuid, selected_team uuid)
RETURNS uuid LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
SELECT parent.id
FROM task_sets controller
JOIN audit_logs admission ON admission.id = launch_task_set_latest_authorization(controller.id, controller.organization_id)
JOIN runs parent ON parent.id = CASE WHEN admission.metadata->>'parentRunId'
  ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  THEN (admission.metadata->>'parentRunId')::uuid END
WHERE controller.id = candidate_set
  AND admission.actor_type IN ('user', 'agent')
  AND admission.actor_id = CASE admission.actor_type
    WHEN 'user' THEN controller.owner_user_id::text ELSE parent.agent_id::text END
  AND admission.metadata->>'parentAgentId' = parent.agent_id::text
  AND admission.metadata->>'ownerUserId' = controller.owner_user_id::text
  AND admission.metadata->>'executionAgentId' = controller.execution_agent_id::text
  AND admission.metadata->>'teamId' = selected_team::text
  AND admission.metadata->'processor' = controller.processor
  AND admission.metadata->'processorPin' = COALESCE(controller.processor_pin, 'null'::jsonb)
  AND launch_task_set_parent_is_authorized(controller.id, parent.id, parent.agent_id, selected_team);
$function$;

CREATE FUNCTION launch_task_set_parent_binding_current(candidate_set uuid, selected_team uuid)
RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
SELECT NOT EXISTS (
  SELECT 1 FROM task_sets controller
  JOIN audit_logs admission ON admission.id = launch_task_set_latest_authorization(controller.id, controller.organization_id)
  WHERE controller.id = candidate_set AND admission.metadata ? 'parentRunId'
    AND launch_task_set_parent_run(controller.id, selected_team) IS NULL
);
$function$;

CREATE FUNCTION launch_task_set_mail_parent_current(
  message_id uuid, target_thread uuid, target_agent uuid, selected_team uuid
) RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
SELECT NOT EXISTS (
  SELECT 1 FROM messages kickoff
  JOIN agent_mailbox_messages mail ON mail.id = CASE
    WHEN kickoff.client_message_id ~ '^mailbox:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
    THEN substring(kickoff.client_message_id FROM 9)::uuid END
  WHERE kickoff.id = message_id AND kickoff.role = 'system' AND kickoff.thread_id = target_thread
    AND mail.to_agent_id = target_agent AND mail.task_set_id IS NOT NULL
    AND NOT launch_task_set_parent_binding_current(mail.task_set_id, selected_team)
);
$function$;

CREATE OR REPLACE FUNCTION launch_task_set_is_authorized(candidate_set uuid, selected_team uuid, admission_cutoff timestamptz)
RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
SELECT (launch_task_set_parent_run(s.id, selected_team) IS NOT NULL OR EXISTS (
        SELECT 1 FROM audit_logs audit
        JOIN agent_trigger_deliveries delivery ON delivery.id::text = audit.metadata->>'triggerDeliveryId'
        JOIN agent_triggers trigger ON trigger.id = delivery.trigger_id AND trigger.agent_id = s.execution_agent_id
        WHERE audit.resource_id = s.id::text AND audit.outcome = 'success'
          AND audit.action IN ('task_set.start', 'task_set.resume', 'task_set.retry')
          AND audit.actor_type = 'user' AND audit.actor_id = s.owner_user_id::text
          AND audit.organization_id = s.organization_id AND audit.resource_type = 'task_set'
          AND delivery.source = 'explicit_human_start'
          AND delivery.payload->>'kind' = replace(audit.action, '.', '_')
          AND delivery.payload->'processor' = s.processor::jsonb
          AND delivery.payload->'processorPin' = COALESCE(s.processor_pin::jsonb, 'null'::jsonb)
          AND delivery.payload->>'subjectId' = s.id::text AND delivery.payload->>'actorId' = audit.actor_id
          AND delivery.payload->>'organizationId' = audit.organization_id::text
          AND delivery.payload->>'teamId' = selected_team::text
          AND launch_delivery_is_current(delivery.id, trigger.id)
          AND audit.id = launch_task_set_latest_authorization(s.id, s.organization_id)
      )
      OR (s.created_at < admission_cutoff AND EXISTS (
        SELECT 1 FROM queue_jobs job WHERE job.topic = 'task_set.execute'
          AND job.payload->>'taskSetId' = s.id::text AND job.enqueued_at < admission_cutoff
      ) AND NOT EXISTS (
        SELECT 1 FROM audit_logs later WHERE later.organization_id = s.organization_id
          AND later.resource_type = 'task_set' AND later.resource_id = s.id::text
          AND later.action IN ('task_set.start', 'task_set.resume', 'task_set.retry')
          AND later.outcome = 'success' AND later.created_at >= admission_cutoff
      )))
FROM task_sets s WHERE s.id = candidate_set;
$function$;
