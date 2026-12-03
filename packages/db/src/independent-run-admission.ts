import { Prisma, type PrismaClient } from '@prisma/client'
import { channelOwningTeamIdSql } from './team-scope.js'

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

export const runTriggerContributorsAreCurrent = async (db: Reader, runId: string): Promise<boolean> => {
  const [result] = await db.$queryRaw<{ allowed: boolean }[]>(Prisma.sql`
    SELECT launch_run_contributors_current(${runId}::uuid) AS allowed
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

const owningTeam = channelOwningTeamIdSql(Prisma.raw('c'))
const runOwningTeam = channelOwningTeamIdSql(Prisma.raw('run_channel'))
const delegationParentTeam = channelOwningTeamIdSql(Prisma.raw('parent_channel'))

// The dispatcher's durable assignment binds this exact child to the invoking run.
const delegationOriginIsAdmitted = Prisma.sql`
  EXISTS (
    SELECT 1 FROM runs parent
    JOIN threads parent_thread ON parent_thread.id = parent.thread_id
    JOIN channels parent_channel ON parent_channel.id = parent_thread.channel_id
    JOIN messages brief ON brief.id = r.trigger_message_id AND brief.thread_id = r.thread_id
    JOIN agents target ON target.id = r.agent_id AND target.organization_id = c.organization_id
    WHERE parent.id = delegation.parent_run_id AND parent.id <> r.id
      AND delegation.target_run_id = r.id AND delegation.target_agent_id = r.agent_id
      AND delegation.coordinator_agent_id = parent.agent_id AND delegation.return_thread_id = parent.thread_id
      AND delegation.organization_id = c.organization_id AND parent_channel.organization_id = c.organization_id
      AND ${delegationParentTeam} = ${owningTeam}
      AND brief.role = 'system' AND brief.client_message_id = 'delegation-brief:' || delegation.id::text
      AND (c.system_channel_type IS DISTINCT FROM 'system_agent' OR (
        delegation.kind IN ('lead', 'design') AND target.system_managed AND c.type = 'dm'
        AND c.visibility = 'private' AND c.deleted_at IS NULL AND c.archived_at IS NULL
        AND c.dm_key = 'gagent:' || target.system_slug || ':' || c.organization_id::text
          || ':' || delegation.requesting_user_id::text || ':' || ${owningTeam}::text
        AND EXISTS (SELECT 1 FROM agent_bindings binding WHERE binding.agent_id = target.id AND binding.channel_id = c.id)
        AND EXISTS (SELECT 1 FROM channel_members member WHERE member.channel_id = c.id
          AND member.user_id = delegation.requesting_user_id)
      ))
      AND launch_run_has_evidence(parent.id, fence.cutoff) AND launch_run_contributors_current(parent.id)
  )
`


const launchOrigin = Prisma.sql`
  COALESCE(
    CASE WHEN c.system_channel_type = 'system_agent' AND origin.message_id IS NOT NULL THEN
      launch_global_brief_admission(origin.run_id, origin.agent_id, origin.actor_id, origin.message_id,
        origin.trigger_id, origin.delivery_id, origin.parent_id, t.id, c.id, c.organization_id, fence.cutoff)
    END,
    launch_mailbox_dispatch_admission(origin.agent_id, origin.actor_id, origin.message_id,
      origin.trigger_id, origin.delivery_id, t.id, c.id, c.organization_id, ${owningTeam}),
    launch_bound_todo_admission(origin.agent_id, origin.actor_id, origin.message_id,
      origin.trigger_id, origin.delivery_id, t.id, c.id, c.organization_id, ${owningTeam}),
    CASE WHEN EXISTS (
      SELECT 1 FROM agent_trigger_deliveries delivery WHERE delivery.id = origin.delivery_id
        AND delivery.source = 'explicit_human_start' AND delivery.payload->>'kind' = 'computer_launch'
    ) THEN
      launch_origin_is_admitted(origin.run_id, origin.agent_id, origin.principal_id, origin.actor_id,
        origin.message_id, origin.trigger_id, origin.delivery_id, NULL,
        t.id, c.id, c.organization_id, ${owningTeam}, fence.cutoff)
    END,
    launch_task_set_room_mail_admission(origin.agent_id, origin.actor_id, origin.message_id,
      t.id, c.id, c.organization_id, ${owningTeam}, fence.cutoff),
    launch_origin_is_admitted(origin.run_id, origin.agent_id, origin.principal_id, origin.actor_id,
      origin.message_id, origin.trigger_id, origin.delivery_id, origin.parent_id,
      t.id, c.id, c.organization_id, c.team_id, fence.cutoff)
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
  const [result] = await db.$queryRaw<{ allowed: boolean; taskSetParentCurrent: boolean }[]>(Prisma.sql`
    SELECT (
      ${launchOrigin}
      OR ${delegationOriginIsAdmitted}
      OR (launch_run_has_evidence(r.id, fence.cutoff))
      OR (p.seq IS NOT NULL AND p.created_at < fence.cutoff)
    ) AND (launch_run_contributors_current(r.id)) AS allowed,
    launch_task_set_mail_parent_current(origin.message_id, t.id, r.agent_id, ${owningTeam}) AS "taskSetParentCurrent"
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
  if (result?.taskSetParentCurrent === false || !admit(result?.allowed === true, input.runId)) {
    throw new IndependentRunAdmissionError()
  }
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
    launch_delivery_is_current(p.trigger_delivery_id, p.trigger_id))
  AND NOT EXISTS (SELECT 1 FROM runs parent WHERE parent.id = p.launch_parent_run_id
    AND NOT (launch_run_contributors_current(parent.id)))
  AND launch_task_set_mail_parent_current(p.message_id, p.thread_id, p.agent_id, ${owningTeam})
`
const staleStandingDelivery = Prisma.sql`
  SELECT delivery.id
  FROM agent_trigger_deliveries delivery
  JOIN agent_triggers trigger ON trigger.id = delivery.trigger_id
  WHERE delivery.id = p.trigger_delivery_id AND trigger.id = p.trigger_id
    AND trigger.type <> 'manual' AND delivery.status IN ('pending', 'delivered')
    AND delivery.launch_revision <> trigger.launch_revision
`

export const pendingRunSweepAdmission = () => {
  const admitted = process.env.NESSIE_INDEPENDENT_RUN_ADMISSION_MODE === 'compare'
    ? pendingContributorIsCurrent
    : Prisma.sql`${pendingContributorIsCurrent} AND ${pendingOriginIsAdmitted}`
  return Prisma.sql`((${admitted}) OR (p.trigger_id IS NOT NULL AND p.trigger_delivery_id IS NOT NULL
    AND EXISTS (${staleStandingDelivery})))`
}

export const settleStalePendingTriggerDeliveries = async (
  tx: Prisma.TransactionClient, rejected: bigint[],
): Promise<void> => {
  // Preserve any adopted receipt, even after its run or workflow completes.
  await tx.$executeRaw(Prisma.sql`
    UPDATE agent_trigger_deliveries delivery
    SET status = 'skipped', error_message = 'trigger_paused', next_retry_at = NULL
    FROM run_thread_pending_messages p
    WHERE p.seq IN (${Prisma.join(rejected)}) AND delivery.id = p.trigger_delivery_id
      AND delivery.status IN ('pending', 'delivered')
      AND EXISTS (${staleStandingDelivery})
      AND NOT trigger_delivery_has_adoption(delivery.id)
  `)
}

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
  const recorded = await db.$queryRaw<{ run_id: string }[]>(Prisma.sql`
    INSERT INTO independent_run_admission_receipts (run_id, verified, write_permit, trigger_delivery_ids)
    SELECT r.id, ${verified}, ${writeTarget},
      array_remove(r.drained_trigger_delivery_ids || ARRAY[r.trigger_delivery_id, controller.trigger_delivery_id,
        parent.trigger_delivery_id] || COALESCE(parent.drained_trigger_delivery_ids, ARRAY[]::uuid[])
        || COALESCE(parent_receipt.trigger_delivery_ids, ARRAY[]::uuid[]), NULL)
    FROM runs r
    JOIN threads run_thread ON run_thread.id = r.thread_id
    JOIN channels run_channel ON run_channel.id = run_thread.channel_id
    LEFT JOIN messages kickoff ON kickoff.id = r.trigger_message_id AND kickoff.thread_id = r.thread_id
      AND kickoff.role = 'system'
    LEFT JOIN agent_mailbox_messages mail ON kickoff.client_message_id = 'mailbox:' || mail.id::text
      AND mail.to_agent_id = r.agent_id AND mail.organization_id = run_channel.organization_id
    LEFT JOIN workflow_step_runs step ON step.id = mail.workflow_step_run_id
      AND step.workflow_run_id = mail.workflow_run_id AND mail.trigger_delivery_id IS NULL
    LEFT JOIN workflow_runs controller ON controller.id = step.workflow_run_id
    LEFT JOIN agent_delegations delegation ON delegation.id = r.delegation_invocation_id
      AND (delegation.target_run_id = r.id OR delegation.continuation_run_id = r.id)
    LEFT JOIN plans plan ON plan.id = controller.plan_id AND plan.organization_id = controller.organization_id
    LEFT JOIN plan_steps plan_step ON plan_step.id = controller.plan_step_id AND plan_step.plan_id = plan.id
    LEFT JOIN runs parent ON parent.id = COALESCE(r.launch_parent_run_id, r.restart_of_run_id,
      r.continuation_of_run_id, delegation.parent_run_id, controller.parent_run_id,
      CASE WHEN plan_step.id IS NOT NULL THEN plan.run_id END,
      launch_task_set_parent_run(mail.task_set_id, ${runOwningTeam}))
    LEFT JOIN independent_run_admission_receipts parent_receipt ON parent_receipt.run_id = parent.id
      AND parent_receipt.verified
    WHERE r.id = ${runId}::uuid
      AND launch_task_set_parent_binding_current(mail.task_set_id, ${runOwningTeam})
    ON CONFLICT (run_id) DO UPDATE SET
      verified = independent_run_admission_receipts.verified OR EXCLUDED.verified,
      write_permit = EXCLUDED.write_permit,
      trigger_delivery_ids = ARRAY(SELECT DISTINCT unnest(
        independent_run_admission_receipts.trigger_delivery_ids || EXCLUDED.trigger_delivery_ids))
    RETURNING run_id
  `)
  if (!recorded.length) throw new IndependentRunAdmissionError()
}

export const readTaskSetAttemptOrigin = async (
  db: Reader, id: string,
): Promise<{ verified: boolean; parentRunId: string | null; controllerDeliveryId: string | null } | null> => {
  const [result] = await db.$queryRaw<{
    allowed: boolean; parentRunId: string | null; parentCurrent: boolean; controllerDeliveryId: string | null
  }[]>(Prisma.sql`
    SELECT (
      launch_task_set_is_authorized(s.id, ${owningTeam}, fence.cutoff)
    ) AS allowed, launch_task_set_parent_run(s.id, ${owningTeam}) AS "parentRunId",
    launch_task_set_parent_binding_current(s.id, ${owningTeam}) AS "parentCurrent",
    launch_task_set_manual_delivery(s.id, ${owningTeam}) AS "controllerDeliveryId"
    FROM task_sets s
    JOIN threads t ON t.id = s.execution_thread_id JOIN channels c ON c.id = t.channel_id
    CROSS JOIN independent_run_admission_fence fence
    WHERE s.id = ${id}::uuid
  `)
  if (result?.parentCurrent === false) return null
  const verified = result?.allowed === true
  return admit(verified, id) ? {
    verified,
    parentRunId: result?.parentRunId ?? null,
    controllerDeliveryId: verified ? result?.controllerDeliveryId ?? null : null,
  } : null
}

export const readTaskSetAttemptAdmission = async (db: Reader, id: string): Promise<boolean | null> =>
  (await readTaskSetAttemptOrigin(db, id))?.verified ?? null

export const readTaskSetManualDelivery = async (db: Reader, id: string): Promise<string | null> => {
  const [result] = await db.$queryRaw<{ deliveryId: string | null }[]>(Prisma.sql`
    SELECT launch_task_set_manual_delivery(s.id, ${owningTeam}) AS "deliveryId"
    FROM task_sets s JOIN threads t ON t.id = s.execution_thread_id JOIN channels c ON c.id = t.channel_id
    WHERE s.id = ${id}::uuid
  `)
  return result?.deliveryId ?? null
}

export const readTaskSetRunManualDelivery = async (
  db: Reader, input: { runId: string; organizationId: string; teamId: string; userId: string },
): Promise<string | null> => {
  const [result] = await db.$queryRaw<{ deliveryId: string | null }[]>(Prisma.sql`
    SELECT launch_task_set_run_manual_delivery(
      ${input.runId}::uuid, ${input.organizationId}::uuid, ${input.teamId}::uuid, ${input.userId}::uuid
    ) AS "deliveryId"
  `)
  return result?.deliveryId ?? null
}
