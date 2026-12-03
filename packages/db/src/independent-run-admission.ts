import { Prisma, type PrismaClient } from '@prisma/client'

type Reader = Pick<PrismaClient, '$queryRaw'>

export class IndependentRunAdmissionError extends Error {
  constructor() {
    super('INDEPENDENT_RUN_ADMISSION_REQUIRED')
  }
}

// Compare is an explicit rollout override. The migration owns the cutoff;
// worker restarts and changes to application clocks cannot move the boundary.
const admit = (allowed: boolean, id: string): boolean => {
  if (allowed) return true
  if (process.env.NESSIE_INDEPENDENT_RUN_ADMISSION_MODE !== 'compare') return false
  console.warn(JSON.stringify({ event: 'run.admission.would_deny', id }))
  return true
}

const deliveryIsRunnable = Prisma.sql`
  delivery.launch_revision = trigger.launch_revision AND (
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
`

const contributorIsCurrent = (deliveryId: Prisma.Sql, triggerId: Prisma.Sql = Prisma.sql`NULL::uuid`) => Prisma.sql`
  EXISTS (SELECT 1 FROM agent_trigger_deliveries delivery
    JOIN agent_triggers trigger ON trigger.id = delivery.trigger_id
    WHERE delivery.id = ${deliveryId}
      AND (${triggerId} IS NULL OR trigger.id = ${triggerId})
      AND ${deliveryIsRunnable})
`

const contributorsAreCurrent = (alias: 'r' | 'parent' | 'workflow_parent') => {
  const row = Prisma.raw(alias)
  return Prisma.sql`
  (${row}.trigger_delivery_id IS NULL OR
    ${contributorIsCurrent(Prisma.sql`${row}.trigger_delivery_id`, Prisma.sql`${row}.trigger_id`)})
  AND NOT EXISTS (
    SELECT 1 FROM (
      SELECT DISTINCT id FROM unnest(${row}.drained_trigger_delivery_ids || COALESCE((
        SELECT receipt.trigger_delivery_ids FROM independent_run_admission_receipts receipt WHERE receipt.run_id = ${row}.id
      ), ARRAY[]::uuid[])) AS retained(id)
      WHERE id IS DISTINCT FROM ${row}.trigger_delivery_id
    ) contributor
    WHERE NOT ${contributorIsCurrent(Prisma.sql`contributor.id`)}
  )
`
}
const runContributorsAreCurrent = contributorsAreCurrent('r')

export const runTriggerContributorsAreCurrent = async (db: Reader, runId: string): Promise<boolean> => {
  const [result] = await db.$queryRaw<{ allowed: boolean }[]>(Prisma.sql`
    SELECT ${runContributorsAreCurrent} AS allowed FROM runs r WHERE r.id = ${runId}::uuid
  `)
  return result?.allowed === true
}

// Keep the admitted generations stable through scheduled checklist materialization.
export const lockRunTriggerContributors = async (tx: Prisma.TransactionClient, runId: string): Promise<void> => {
  await tx.$queryRaw(Prisma.sql`
    SELECT trigger.id FROM agent_triggers trigger
    WHERE trigger.id IN (
      SELECT delivery.trigger_id FROM runs r
      LEFT JOIN independent_run_admission_receipts receipt ON receipt.run_id = r.id
      JOIN agent_trigger_deliveries delivery ON delivery.id = ANY(
        r.drained_trigger_delivery_ids || ARRAY[r.trigger_delivery_id] ||
          COALESCE(receipt.trigger_delivery_ids, ARRAY[]::uuid[]))
      WHERE r.id = ${runId}::uuid
    )
    ORDER BY trigger.id FOR NO KEY UPDATE
  `)
  if (!await runTriggerContributorsAreCurrent(tx, runId)) throw new IndependentRunAdmissionError()
}

const taskSetOrigin = Prisma.sql`
      EXISTS (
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
          AND delivery.payload->>'teamId' = c.team_id::text
          AND ${deliveryIsRunnable}
          AND NOT EXISTS (
            SELECT 1 FROM audit_logs later
            WHERE later.organization_id = audit.organization_id AND later.resource_type = 'task_set'
              AND later.resource_id = audit.resource_id AND later.outcome = 'success'
              AND later.action IN ('task_set.start', 'task_set.resume', 'task_set.retry')
              AND (later.created_at, later.id) > (audit.created_at, audit.id)
          )
      )
      OR (s.created_at < fence.cutoff AND EXISTS (
        SELECT 1 FROM queue_jobs job WHERE job.topic = 'task_set.execute'
          AND job.payload->>'taskSetId' = s.id::text AND job.enqueued_at < fence.cutoff
      ) AND NOT EXISTS (
        SELECT 1 FROM audit_logs later WHERE later.organization_id = s.organization_id
          AND later.resource_type = 'task_set' AND later.resource_id = s.id::text
          AND later.action IN ('task_set.start', 'task_set.resume', 'task_set.retry')
          AND later.outcome = 'success' AND later.created_at >= fence.cutoff
      ))
`

// Legacy evidence ties the same physical run to a pre-cutoff execution job or
// to its item's pre-cutoff direct attempt or recorded execution task.
const runAdmissionProof = (run: 'parent' | 'r' | 'workflow_parent') => {
  const row = Prisma.raw(run)
  return Prisma.sql`
    EXISTS (SELECT 1 FROM independent_run_admission_receipts receipt
      WHERE receipt.run_id = ${row}.id AND receipt.verified)
    OR (${row}.created_at < fence.cutoff AND (
      EXISTS (
        SELECT 1 FROM queue_jobs job WHERE job.run_id = ${row}.id AND job.topic = 'run.execute'
          AND job.enqueued_at < fence.cutoff AND job.payload->>'runId' = ${row}.id::text
          AND job.payload->>'agentId' = ${row}.agent_id::text AND job.payload->>'threadId' = ${row}.thread_id::text
      )
      OR (${row}.started_at < fence.cutoff AND EXISTS (
        SELECT 1 FROM tasks task WHERE task.run_id = ${row}.id AND task.agent_id = ${row}.agent_id
          AND task.created_at < fence.cutoff
      ))
      OR EXISTS (
        SELECT 1 FROM task_set_attempts attempt
        JOIN task_set_items item ON item.id = attempt.item_id
        JOIN task_sets controller ON controller.id = item.task_set_id
        WHERE attempt.run_id = ${row}.id AND attempt.created_at < fence.cutoff
          AND controller.execution_agent_id = ${row}.agent_id
          AND controller.execution_thread_id = ${row}.thread_id
      )
    ))
  `
}

const launchOrigin = Prisma.sql`
  EXISTS (
    SELECT 1 FROM runs parent
    JOIN threads pt ON pt.id = parent.thread_id JOIN channels pc ON pc.id = pt.channel_id
    WHERE parent.id = origin.parent_id AND parent.id IS DISTINCT FROM origin.run_id
      AND pc.organization_id = c.organization_id AND pc.team_id = c.team_id
      AND (${runAdmissionProof('parent')}) AND (${contributorsAreCurrent('parent')})
  )
  OR EXISTS (
    SELECT 1 FROM agent_trigger_deliveries delivery
    JOIN agent_triggers trigger ON trigger.id = delivery.trigger_id
    WHERE delivery.id = origin.delivery_id AND trigger.agent_id = origin.agent_id
      AND ${deliveryIsRunnable}
      AND (
        (origin.trigger_id = trigger.id AND delivery.source IS DISTINCT FROM 'explicit_human_start')
        OR (
          (origin.trigger_id IS NULL OR origin.trigger_id = trigger.id)
          AND delivery.source = 'explicit_human_start'
          AND delivery.payload->>'actorId' = origin.actor_id
          AND trigger.type = 'manual' AND delivery.status = 'delivered'
          AND delivery.payload->>'organizationId' = c.organization_id::text
          AND delivery.payload->>'teamId' = c.team_id::text
          AND delivery.payload->>'subjectId' = CASE delivery.payload->>'kind'
            WHEN 'computer_launch' THEN t.id::text
            WHEN 'integration_handoff' THEN t.id::text
            WHEN 'designer_draft' THEN (
              SELECT kickoff.thread_id::text FROM messages kickoff
              WHERE kickoff.id = origin.message_id AND kickoff.thread_id = t.id AND kickoff.role = 'system'
                AND delivery.payload->>'messageId' = kickoff.id::text
                AND delivery.payload->>'channelId' = c.id::text
                AND kickoff.metadata #>> '{globalAgentDraft,requestedByUserId}' = origin.actor_id)
            WHEN 'todo_run_now' THEN (
              SELECT kickoff.metadata #>> '{todoKickoff,todoId}' FROM messages kickoff
              WHERE kickoff.id = origin.message_id AND kickoff.thread_id = t.id AND kickoff.role = 'system')
            WHEN 'board_project_manager' THEN (
              SELECT kickoff.metadata #>> '{projectManagerBoard,boardId}' FROM messages kickoff
              WHERE kickoff.id = origin.message_id AND kickoff.thread_id = t.id AND kickoff.role = 'system')
          END
        )
      )
  )
  OR EXISTS (
    SELECT 1 FROM messages kickoff
    JOIN messages source ON source.thread_id = kickoff.thread_id AND (
      source.id = kickoff.id OR (
        kickoff.role = 'system' AND kickoff.channel_decision IS NOT NULL
        AND source.id::text = kickoff.metadata #>> '{channelPolicyKickoff,sourceMessageId}'
        AND replace(kickoff.id::text, '-', '') = overlay(overlay(
          left(encode(digest('nessie:channel-policy:' || source.id::text || ':' ||
            origin.agent_id::text || ':' || COALESCE(origin.principal_id::text, ''), 'sha256'), 'hex'), 32)
          placing '5' from 13 for 1) placing 'a' from 17 for 1)
      )
    )
    JOIN queue_jobs ingress ON ingress.topic = 'orchestrate.decide'
      AND (
        ingress.idempotency_key IN ('orchestrate:' || source.id::text,
          'orchestrate:invite:' || source.id::text || ':' || origin.agent_id::text)
        OR EXISTS (SELECT 1 FROM agent_cards card
          WHERE card.response_message_id = source.id AND card.agent_id = origin.agent_id
            AND card.thread_id = t.id AND card.organization_id = c.organization_id
            AND ingress.idempotency_key = 'orchestrate:card:' || card.id::text)
        OR (
          ingress.idempotency_key = 'orchestrate:outbox:' || source.id::text
          AND EXISTS (SELECT 1 FROM outbox_items item
            WHERE item.sent_back_message_id = source.id AND item.organization_id = c.organization_id)
        )
      )
      AND ingress.payload->>'messageId' = source.id::text
      AND ingress.payload->>'threadId' = t.id::text
      AND ingress.payload->>'channelId' = c.id::text
      AND ingress.payload #>> '{actorContext,actor,actorType}' = 'user'
      AND ingress.payload #>> '{actorContext,actor,actorId}' = source.user_id::text
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ingress.payload->'channelAgents') = 'array'
          THEN ingress.payload->'channelAgents' ELSE '[]'::jsonb END) AS candidate(value)
        WHERE candidate.value->>'id' = origin.agent_id::text
          AND candidate.value->>'principalUserId' IS NOT DISTINCT FROM origin.principal_id::text
      )
    WHERE kickoff.id = origin.message_id AND kickoff.thread_id = t.id
      AND source.role = 'user' AND source.agent_id IS NULL AND source.user_id IS NOT NULL
      AND source.metadata->>'delegatedFromRunId' IS NULL
  )
  OR EXISTS (
    SELECT 1 FROM messages kickoff
    JOIN agent_mailbox_messages mail ON kickoff.client_message_id = 'mailbox:' || mail.id::text
      AND mail.to_agent_id = origin.agent_id AND mail.organization_id = c.organization_id
    JOIN workflow_step_runs step ON step.id = mail.workflow_step_run_id
      AND step.workflow_run_id = mail.workflow_run_id
    JOIN workflow_runs controller ON controller.id = step.workflow_run_id
      AND controller.organization_id = c.organization_id
    JOIN workflow_installations installation ON installation.id = controller.installation_id
      AND installation.team_id = c.team_id
    LEFT JOIN agent_trigger_deliveries delivery ON delivery.id = controller.trigger_delivery_id
      AND delivery.trigger_id = controller.trigger_id
    LEFT JOIN agent_triggers trigger ON trigger.id = delivery.trigger_id
      AND trigger.workflow_installation_id = controller.installation_id
    LEFT JOIN plans plan ON plan.id = controller.plan_id AND plan.organization_id = c.organization_id
    LEFT JOIN plan_steps plan_step ON plan_step.id = controller.plan_step_id AND plan_step.plan_id = plan.id
    LEFT JOIN runs workflow_parent ON workflow_parent.id = COALESCE(
      controller.parent_run_id, CASE WHEN plan_step.id IS NOT NULL THEN plan.run_id END)
    LEFT JOIN threads wt ON wt.id = workflow_parent.thread_id
    LEFT JOIN channels wc ON wc.id = wt.channel_id
    WHERE kickoff.id = origin.message_id AND kickoff.thread_id = t.id AND kickoff.role = 'system'
      AND controller.execution_admitted_at IS NOT NULL
      AND (
        (trigger.id IS NOT NULL AND ${deliveryIsRunnable} AND (
          delivery.source IS DISTINCT FROM 'explicit_human_start' OR (
            delivery.payload->>'organizationId' = c.organization_id::text
            AND delivery.payload->>'teamId' = c.team_id::text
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
        OR (controller.trigger_delivery_id IS NULL AND controller.execution_admitted_at < fence.cutoff)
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
          SELECT 1 FROM legacy_lineage WHERE id <> controller.id AND admitted_at < fence.cutoff
        ))
        OR (wc.organization_id = c.organization_id AND wc.team_id = c.team_id
          AND (${runAdmissionProof('workflow_parent')}) AND (${contributorsAreCurrent('workflow_parent')})))
  )
  OR EXISTS (
    SELECT 1 FROM messages kickoff
    JOIN agent_mailbox_messages mail ON kickoff.client_message_id = 'mailbox:' || mail.id::text
      AND mail.to_agent_id = origin.agent_id AND mail.organization_id = c.organization_id
    JOIN task_sets s ON s.id = mail.task_set_id AND s.organization_id = c.organization_id
    JOIN threads st ON st.id = s.execution_thread_id
    JOIN channels sc ON sc.id = st.channel_id AND sc.team_id = c.team_id
    WHERE kickoff.id = origin.message_id AND kickoff.thread_id = t.id AND kickoff.role = 'system'
      AND (${taskSetOrigin})
  )
`

export const assertRunAdmission = async (
  db: Reader, input: {
    runId: string; agentId: string; threadId: string;
    actorContext?: { actor: { actorType: string; actorId: string } }
  },
  pendingSeq?: bigint,
): Promise<void> => {
  const actor = input.actorContext?.actor
  const actorId = actor?.actorType === 'user' ? actor.actorId : null
  const [result] = await db.$queryRaw<{ allowed: boolean }[]>(Prisma.sql`
    SELECT (
      ${launchOrigin}
      OR (${runAdmissionProof('r')})
      OR (p.seq IS NOT NULL AND p.created_at < fence.cutoff)
    ) AND (${runContributorsAreCurrent}) AS allowed
    FROM runs r
    JOIN threads t ON t.id = r.thread_id JOIN channels c ON c.id = t.channel_id
    CROSS JOIN independent_run_admission_fence fence
    LEFT JOIN run_thread_pending_messages p ON p.seq = ${pendingSeq ?? null}::bigint
      AND p.agent_id = r.agent_id AND p.thread_id = r.thread_id
      AND p.principal_user_id IS NOT DISTINCT FROM r.principal_user_id
    LEFT JOIN agent_delegations delegation ON delegation.id = r.delegation_invocation_id
      AND (delegation.target_run_id = r.id OR delegation.continuation_run_id = r.id)
    CROSS JOIN LATERAL (
      SELECT r.id AS run_id, r.agent_id, r.principal_user_id AS principal_id,
        ${actorId}::text AS actor_id, COALESCE(p.message_id, r.trigger_message_id) AS message_id,
        r.trigger_id, r.trigger_delivery_id AS delivery_id,
        COALESCE(r.launch_parent_run_id, r.restart_of_run_id,
          r.continuation_of_run_id, delegation.parent_run_id) AS parent_id
    ) origin
    WHERE r.id = ${input.runId}::uuid AND r.agent_id = ${input.agentId}::uuid
      AND r.thread_id = ${input.threadId}::uuid
  `)
  if (!admit(result?.allowed === true, input.runId)) throw new IndependentRunAdmissionError()
  await recordRunAdmission(db, input.runId, result?.allowed === true)
}

// Shared with the sweep so rejected rows cannot fill its bounded candidate list.
export const pendingRunAdmissionJoins = Prisma.sql`
    JOIN threads t ON t.id = p.thread_id AND t.channel_id = p.channel_id
    JOIN channels c ON c.id = t.channel_id
    CROSS JOIN independent_run_admission_fence fence
    CROSS JOIN LATERAL (
      SELECT NULL::uuid AS run_id, p.agent_id, p.principal_user_id AS principal_id, p.message_id,
        CASE WHEN p.actor_context #>> '{actor,actorType}' = 'user'
          THEN p.actor_context #>> '{actor,actorId}' END AS actor_id, p.trigger_id,
        p.trigger_delivery_id AS delivery_id, p.launch_parent_run_id AS parent_id
    ) origin
`
const pendingOriginIsAdmitted = Prisma.sql`(p.created_at < fence.cutoff OR ${launchOrigin})`
const pendingContributorIsCurrent = Prisma.sql`
  (p.trigger_delivery_id IS NULL OR
    ${contributorIsCurrent(Prisma.sql`p.trigger_delivery_id`, Prisma.sql`p.trigger_id`)})
  AND NOT EXISTS (SELECT 1 FROM runs parent WHERE parent.id = p.launch_parent_run_id
    AND NOT (${contributorsAreCurrent('parent')}))
`
export const pendingRunSweepAdmission = () => process.env.NESSIE_INDEPENDENT_RUN_ADMISSION_MODE === 'compare'
  ? pendingContributorIsCurrent
  : Prisma.sql`${pendingContributorIsCurrent} AND ${pendingOriginIsAdmitted}`

export const readPendingRunAdmissions = async (
  db: Reader, seqs: bigint[],
): Promise<Set<bigint>> => {
  const rows = await db.$queryRaw<{ seq: bigint; allowed: boolean; current: boolean }[]>(Prisma.sql`
    SELECT p.seq, ${pendingOriginIsAdmitted} AS allowed, ${pendingContributorIsCurrent} AS current
    FROM run_thread_pending_messages p
    ${pendingRunAdmissionJoins}
    WHERE p.seq IN (${Prisma.join(seqs)})
  `)
  return new Set(rows.filter(row => row.current && admit(row.allowed, String(row.seq))).map(row => row.seq))
}

export const recordRunAdmission = async (
  db: Reader, runId: string, verified: boolean, writeTarget: 'queue' | 'task_set_attempt' = 'queue',
): Promise<void> => {
  await db.$queryRaw(Prisma.sql`
    INSERT INTO independent_run_admission_receipts (run_id, verified, write_permit, trigger_delivery_ids)
    SELECT r.id, ${verified}, ${writeTarget},
      array_remove(r.drained_trigger_delivery_ids || ARRAY[r.trigger_delivery_id, controller.trigger_delivery_id,
        parent.trigger_delivery_id] || COALESCE(parent.drained_trigger_delivery_ids, ARRAY[]::uuid[])
        || COALESCE(parent_receipt.trigger_delivery_ids, ARRAY[]::uuid[]), NULL)
    FROM runs r
    LEFT JOIN messages kickoff ON kickoff.id = r.trigger_message_id AND kickoff.thread_id = r.thread_id
      AND kickoff.role = 'system'
    LEFT JOIN agent_mailbox_messages mail ON kickoff.client_message_id = 'mailbox:' || mail.id::text
      AND mail.to_agent_id = r.agent_id
    LEFT JOIN workflow_step_runs step ON step.id = mail.workflow_step_run_id
      AND step.workflow_run_id = mail.workflow_run_id
    LEFT JOIN workflow_runs controller ON controller.id = step.workflow_run_id
    LEFT JOIN agent_delegations delegation ON delegation.id = r.delegation_invocation_id
      AND (delegation.target_run_id = r.id OR delegation.continuation_run_id = r.id)
    LEFT JOIN plans plan ON plan.id = controller.plan_id AND plan.organization_id = controller.organization_id
    LEFT JOIN plan_steps plan_step ON plan_step.id = controller.plan_step_id AND plan_step.plan_id = plan.id
    LEFT JOIN runs parent ON parent.id = COALESCE(r.launch_parent_run_id, r.restart_of_run_id,
      r.continuation_of_run_id, delegation.parent_run_id, controller.parent_run_id,
      CASE WHEN plan_step.id IS NOT NULL THEN plan.run_id END)
    LEFT JOIN independent_run_admission_receipts parent_receipt ON parent_receipt.run_id = parent.id
      AND parent_receipt.verified
    WHERE r.id = ${runId}::uuid
    ON CONFLICT (run_id) DO UPDATE SET
      verified = independent_run_admission_receipts.verified OR EXCLUDED.verified,
      write_permit = EXCLUDED.write_permit,
      trigger_delivery_ids = ARRAY(SELECT DISTINCT unnest(
        independent_run_admission_receipts.trigger_delivery_ids || EXCLUDED.trigger_delivery_ids))
    RETURNING run_id
  `)
}

export const readTaskSetAttemptAdmission = async (db: Reader, id: string): Promise<boolean | null> => {
  const [result] = await db.$queryRaw<{ allowed: boolean }[]>(Prisma.sql`
    SELECT (
      ${taskSetOrigin}
    ) AS allowed
    FROM task_sets s
    JOIN threads t ON t.id = s.execution_thread_id JOIN channels c ON c.id = t.channel_id
    CROSS JOIN independent_run_admission_fence fence
    WHERE s.id = ${id}::uuid
  `)
  const verified = result?.allowed === true
  return admit(verified, id) ? verified : null
}
