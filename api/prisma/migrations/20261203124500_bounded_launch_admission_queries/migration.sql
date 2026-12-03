-- A launch is a point lookup. Keep PostgreSQL from compiling code for all possible
-- entry paths before it can admit a single chat message or trigger delivery.
-- These functions use the caller's privileges and transaction snapshot.
BEGIN;

CREATE FUNCTION launch_delivery_is_current(candidate_delivery uuid, expected_trigger uuid)
RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
SELECT EXISTS (
  SELECT 1 FROM agent_trigger_deliveries delivery
  JOIN agent_triggers trigger ON trigger.id = delivery.trigger_id
  WHERE delivery.id = candidate_delivery AND (expected_trigger IS NULL OR trigger.id = expected_trigger)
    AND delivery.launch_revision = trigger.launch_revision AND (
    (delivery.source = 'explicit_human_start' AND trigger.type = 'manual' AND delivery.status = 'delivered')
    OR (
      delivery.source IS DISTINCT FROM 'explicit_human_start'
      AND delivery.status IN ('pending', 'delivered')
      AND trigger.enabled AND (trigger.status = 'active' OR (
        trigger.status = 'paused' AND trigger.next_run_at IS NULL
        AND trigger.type IN ('scheduled', 'interval') AND delivery.source = 'scheduler'
      ))
    )
  )
);
$function$;

CREATE FUNCTION launch_run_contributors_current(candidate_run uuid)
RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
SELECT (r.trigger_delivery_id IS NULL OR launch_delivery_is_current(r.trigger_delivery_id, r.trigger_id))
  AND NOT EXISTS (
    SELECT 1 FROM (
      SELECT DISTINCT id FROM unnest(r.drained_trigger_delivery_ids || COALESCE(proof.trigger_delivery_ids, '{}'))
        AS retained(id)
      WHERE id IS DISTINCT FROM r.trigger_delivery_id
    ) other
    WHERE NOT launch_delivery_is_current(other.id, NULL)
  )
FROM runs r LEFT JOIN independent_run_admission_receipts proof ON proof.run_id = r.id
WHERE r.id = candidate_run;
$function$;

CREATE FUNCTION launch_run_has_evidence(candidate_run uuid, admission_cutoff timestamptz)
RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
SELECT (EXISTS (SELECT 1 FROM independent_run_admission_receipts receipt
      WHERE receipt.run_id = r.id AND receipt.verified)
    OR (r.created_at < admission_cutoff AND (
      EXISTS (
        SELECT 1 FROM queue_jobs job WHERE job.run_id = r.id AND job.topic = 'run.execute'
          AND job.enqueued_at < admission_cutoff AND job.payload->>'runId' = r.id::text
          AND job.payload->>'agentId' = r.agent_id::text AND job.payload->>'threadId' = r.thread_id::text
      )
      OR (r.started_at < admission_cutoff AND EXISTS (
        SELECT 1 FROM tasks task WHERE task.run_id = r.id AND task.agent_id = r.agent_id
          AND task.created_at < admission_cutoff
      ))
      OR EXISTS (
        SELECT 1 FROM task_set_attempts attempt
        JOIN task_set_items item ON item.id = attempt.item_id
        JOIN task_sets controller ON controller.id = item.task_set_id
        WHERE attempt.run_id = r.id AND attempt.created_at < admission_cutoff
          AND controller.execution_agent_id = r.agent_id
          AND controller.execution_thread_id = r.thread_id
      )
    )))
FROM runs r WHERE r.id = candidate_run;
$function$;

CREATE FUNCTION launch_task_set_is_authorized(candidate_set uuid, selected_team uuid, admission_cutoff timestamptz)
RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
SELECT (EXISTS (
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
          AND NOT EXISTS (
            SELECT 1 FROM audit_logs later
            WHERE later.organization_id = audit.organization_id AND later.resource_type = 'task_set'
              AND later.resource_id = audit.resource_id AND later.outcome = 'success'
              AND later.action IN ('task_set.start', 'task_set.resume', 'task_set.retry')
              AND (later.created_at, later.id) > (audit.created_at, audit.id)
          )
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

CREATE FUNCTION launch_origin_is_admitted(
  candidate_run_id uuid, candidate_agent_id uuid, candidate_principal_id uuid, candidate_actor_id text,
  candidate_message_id uuid, candidate_trigger_id uuid, candidate_delivery_id uuid, candidate_parent_id uuid,
  source_thread uuid, source_channel uuid, source_org uuid, selected_team uuid, admission_cutoff timestamptz
)
RETURNS boolean LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
BEGIN
  IF candidate_parent_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM runs parent
    JOIN threads pt ON pt.id = parent.thread_id JOIN channels pc ON pc.id = pt.channel_id
    WHERE parent.id = candidate_parent_id AND parent.id IS DISTINCT FROM candidate_run_id
      AND pc.organization_id = source_org AND pc.team_id = selected_team
      AND (launch_run_has_evidence(parent.id, admission_cutoff)) AND (launch_run_contributors_current(parent.id))
  ) THEN
    RETURN true;
  END IF;
  IF candidate_delivery_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM agent_trigger_deliveries delivery
    JOIN agent_triggers trigger ON trigger.id = delivery.trigger_id
    WHERE delivery.id = candidate_delivery_id AND trigger.agent_id = candidate_agent_id
      AND launch_delivery_is_current(delivery.id, trigger.id)
      AND (
        (candidate_trigger_id = trigger.id AND delivery.source IS DISTINCT FROM 'explicit_human_start')
        OR (
          (candidate_trigger_id IS NULL OR candidate_trigger_id = trigger.id)
          AND delivery.source = 'explicit_human_start'
          AND delivery.payload->>'actorId' = candidate_actor_id
          AND trigger.type = 'manual' AND delivery.status = 'delivered'
          AND delivery.payload->>'organizationId' = source_org::text
          AND delivery.payload->>'teamId' = selected_team::text
          AND delivery.payload->>'subjectId' = CASE delivery.payload->>'kind'
            WHEN 'computer_launch' THEN source_thread::text
            WHEN 'integration_handoff' THEN source_thread::text
            WHEN 'designer_draft' THEN (
              SELECT kickoff.thread_id::text FROM messages kickoff
              WHERE kickoff.id = candidate_message_id AND kickoff.thread_id = source_thread AND kickoff.role = 'system'
                AND delivery.payload->>'messageId' = kickoff.id::text
                AND delivery.payload->>'channelId' = source_channel::text
                AND kickoff.metadata #>> '{globalAgentDraft,requestedByUserId}' = candidate_actor_id)
            WHEN 'todo_run_now' THEN (
              SELECT kickoff.metadata #>> '{todoKickoff,todoId}' FROM messages kickoff
              WHERE kickoff.id = candidate_message_id AND kickoff.thread_id = source_thread AND kickoff.role = 'system')
            WHEN 'board_project_manager' THEN (
              SELECT kickoff.metadata #>> '{projectManagerBoard,boardId}' FROM messages kickoff
              WHERE kickoff.id = candidate_message_id AND kickoff.thread_id = source_thread AND kickoff.role = 'system')
          END
        )
      )
  ) THEN
    RETURN true;
  END IF;
  IF candidate_message_id IS NULL THEN RETURN false; END IF;
  IF EXISTS (
    SELECT 1 FROM messages kickoff
    JOIN messages source ON source.thread_id = kickoff.thread_id AND (
      source.id = kickoff.id OR (
        kickoff.role = 'system' AND kickoff.channel_decision IS NOT NULL
        AND source.id::text = kickoff.metadata #>> '{channelPolicyKickoff,sourceMessageId}'
        AND replace(kickoff.id::text, '-', '') = overlay(overlay(
          left(encode(digest('nessie:channel-policy:' || source.id::text || ':' ||
            candidate_agent_id::text || ':' || COALESCE(candidate_principal_id::text, ''), 'sha256'), 'hex'), 32)
          placing '5' from 13 for 1) placing 'a' from 17 for 1)
      )
    )
    JOIN queue_jobs ingress ON ingress.topic = 'orchestrate.decide'
      AND (
        ingress.idempotency_key IN ('orchestrate:' || source.id::text,
          'orchestrate:invite:' || source.id::text || ':' || candidate_agent_id::text)
        OR EXISTS (SELECT 1 FROM agent_cards card
          WHERE card.response_message_id = source.id AND card.agent_id = candidate_agent_id
            AND card.thread_id = source_thread AND card.organization_id = source_org
            AND ingress.idempotency_key = 'orchestrate:card:' || card.id::text)
        OR (
          ingress.idempotency_key = 'orchestrate:outbox:' || source.id::text
          AND EXISTS (SELECT 1 FROM outbox_items item
            WHERE item.sent_back_message_id = source.id AND item.organization_id = source_org)
        )
      )
      AND ingress.payload->>'messageId' = source.id::text
      AND ingress.payload->>'threadId' = source_thread::text
      AND ingress.payload->>'channelId' = source_channel::text
      AND ingress.payload #>> '{actorContext,actor,actorType}' = 'user'
      AND ingress.payload #>> '{actorContext,actor,actorId}' = source.user_id::text
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ingress.payload->'channelAgents') = 'array'
          THEN ingress.payload->'channelAgents' ELSE '[]'::jsonb END) AS candidate(value)
        WHERE candidate.value->>'id' = candidate_agent_id::text
          AND candidate.value->>'principalUserId' IS NOT DISTINCT FROM candidate_principal_id::text
      )
    WHERE kickoff.id = candidate_message_id AND kickoff.thread_id = source_thread
      AND source.role = 'user' AND source.agent_id IS NULL AND source.user_id IS NOT NULL
      AND source.metadata->>'delegatedFromRunId' IS NULL
  ) THEN
    RETURN true;
  END IF;
  IF EXISTS (
    SELECT 1 FROM messages kickoff
    JOIN agent_mailbox_messages mail ON kickoff.client_message_id = 'mailbox:' || mail.id::text
      AND mail.to_agent_id = candidate_agent_id AND mail.organization_id = source_org
    JOIN workflow_step_runs step ON step.id = mail.workflow_step_run_id
      AND step.workflow_run_id = mail.workflow_run_id
    JOIN workflow_runs controller ON controller.id = step.workflow_run_id
      AND controller.organization_id = source_org
    JOIN workflow_installations installation ON installation.id = controller.installation_id
      AND installation.team_id = selected_team
    LEFT JOIN agent_trigger_deliveries delivery ON delivery.id = controller.trigger_delivery_id
      AND delivery.trigger_id = controller.trigger_id
    LEFT JOIN agent_triggers trigger ON trigger.id = delivery.trigger_id
      AND trigger.workflow_installation_id = controller.installation_id
    LEFT JOIN plans plan ON plan.id = controller.plan_id AND plan.organization_id = source_org
    LEFT JOIN plan_steps plan_step ON plan_step.id = controller.plan_step_id AND plan_step.plan_id = plan.id
    LEFT JOIN runs workflow_parent ON workflow_parent.id = COALESCE(
      controller.parent_run_id, CASE WHEN plan_step.id IS NOT NULL THEN plan.run_id END)
    LEFT JOIN threads wt ON wt.id = workflow_parent.thread_id
    LEFT JOIN channels wc ON wc.id = wt.channel_id
    WHERE kickoff.id = candidate_message_id AND kickoff.thread_id = source_thread AND kickoff.role = 'system'
      AND controller.execution_admitted_at IS NOT NULL
      AND (
        (trigger.id IS NOT NULL AND launch_delivery_is_current(delivery.id, trigger.id) AND (
          delivery.source IS DISTINCT FROM 'explicit_human_start' OR (
            delivery.payload->>'organizationId' = source_org::text
            AND delivery.payload->>'teamId' = selected_team::text
            AND EXISTS (
              WITH RECURSIVE lineage(id, parent_id) AS (
                SELECT controller.id, controller.retried_from_workflow_run_id
                UNION
                SELECT previous.id, previous.retried_from_workflow_run_id
                FROM lineage JOIN workflow_runs previous ON previous.id = lineage.parent_id
                WHERE previous.installation_id = controller.installation_id
                  AND previous.organization_id = controller.organization_id
                  AND previous.trigger_id = controller.trigger_id
                  AND previous.trigger_delivery_id = controller.trigger_delivery_id
              )
              SELECT 1 FROM lineage JOIN workflow_runs owner ON owner.id = lineage.id
              WHERE delivery.payload->>'actorId' = CASE delivery.payload->>'kind'
                  WHEN 'workflow_start' THEN CASE WHEN owner.retried_from_workflow_run_id IS NULL
                    THEN owner.started_by_actor_id END
                  WHEN 'workflow_retry' THEN owner.retried_by_actor_id
                END
                AND delivery.payload->>'subjectId' = CASE delivery.payload->>'kind'
                  WHEN 'workflow_start' THEN owner.installation_id::text
                  WHEN 'workflow_retry' THEN owner.retried_from_workflow_run_id::text
                END
            )
          )
        ))
        OR (controller.trigger_delivery_id IS NULL AND controller.execution_admitted_at < admission_cutoff)
        OR (controller.trigger_id IS NULL AND controller.trigger_delivery_id IS NULL AND EXISTS (
          WITH RECURSIVE legacy_lineage(id, parent_id, admitted_at) AS (
            SELECT controller.id, controller.retried_from_workflow_run_id, controller.execution_admitted_at
            UNION
            SELECT previous.id, previous.retried_from_workflow_run_id, previous.execution_admitted_at
            FROM legacy_lineage JOIN workflow_runs previous ON previous.id = legacy_lineage.parent_id
            WHERE previous.installation_id = controller.installation_id
              AND previous.organization_id = controller.organization_id
              AND previous.trigger_id IS NULL AND previous.trigger_delivery_id IS NULL
          )
          SELECT 1 FROM legacy_lineage WHERE id <> controller.id AND admitted_at < admission_cutoff
        ))
        OR (wc.organization_id = source_org AND wc.team_id = selected_team
          AND (launch_run_has_evidence(workflow_parent.id, admission_cutoff)) AND (launch_run_contributors_current(workflow_parent.id))))
  ) THEN
    RETURN true;
  END IF;
  IF EXISTS (
    SELECT 1 FROM messages kickoff
    JOIN agent_mailbox_messages mail ON kickoff.client_message_id = 'mailbox:' || mail.id::text
      AND mail.to_agent_id = candidate_agent_id AND mail.organization_id = source_org
    JOIN task_sets s ON s.id = mail.task_set_id AND s.organization_id = source_org
    JOIN threads st ON st.id = s.execution_thread_id
    JOIN channels sc ON sc.id = st.channel_id AND sc.team_id = selected_team
    WHERE kickoff.id = candidate_message_id AND kickoff.thread_id = source_thread AND kickoff.role = 'system'
      AND (launch_task_set_is_authorized(s.id, selected_team, admission_cutoff))
  ) THEN
    RETURN true;
  END IF;
  RETURN false;
END;
$function$;

COMMIT;
