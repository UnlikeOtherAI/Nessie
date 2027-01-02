import { Prisma, type PrismaClient } from '@prisma/client'
import { channelPolicyContributorsCurrent, channelPolicyRootCurrent } from './channel-policy-delivery.js'
import { skippedWakePayload, standingWake, waitingWakeIds } from './discarded-trigger-wakes.js'
import { workflowAgentAdmission } from './workflow-agent-admission.js'
import { conversationStartAdmission } from './conversation-start-guard.js'
import { channelOwningTeamIdSql } from './team-scope.js'

type Reader = Pick<PrismaClient, '$queryRaw'>
type AdmissionActor = { actor: { actorType: string; actorId: string };
  tenant?: { organizationId: string; teamId?: string | undefined };
  actionContext?: { uoaIdentity?: { subject: string } | undefined; effectiveUserId?: string | undefined;
    purpose?: string | undefined } }

const policyRootForInput = (input: {
  actorContext?: AdmissionActor; messageId?: string | undefined; interactive?: boolean | undefined;
}) => {
  const actor = input.actorContext
  return channelPolicyRootCurrent({
    id: actor?.actor.actorType === 'user' ? actor.actor.actorId : null,
    subject: actor?.actionContext?.uoaIdentity?.subject ?? null,
    effectiveUserId: actor?.actionContext?.effectiveUserId ?? null,
    teamId: actor?.tenant?.teamId ?? null, organizationId: actor?.tenant?.organizationId ?? null,
    purpose: actor?.actionContext?.purpose ?? null,
    messageId: input.messageId ?? null, interactive: input.interactive === true,
  })
}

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

export const runTriggerContributorsAreCurrent = async (
  db: Reader, runId: string,
  kickoff?: { messageId: string; batchMessageIds?: string[]; promptOverride?: string;
    actorContext?: AdmissionActor; interactive?: boolean },
): Promise<boolean> => {
  const [result] = await db.$queryRaw<{ allowed: boolean }[]>(Prisma.sql`
    SELECT COALESCE(${workflowAgentAdmission(kickoff)}, true) AND launch_run_contributors_current(r.id) AND CASE WHEN proof.nested_lineage IS NULL THEN
      NOT nested_run_requires_occurrence(r.id)
    ELSE proof.verified AND (${kickoff === undefined} OR EXISTS (
      SELECT 1 FROM messages m WHERE m.id = r.trigger_message_id AND m.thread_id = r.thread_id
        AND m.id = ${kickoff?.messageId ?? null}::uuid AND ${kickoff?.batchMessageIds ?? []}::uuid[] <@ r.drained_message_ids
        AND (${kickoff?.promptOverride ?? null}::text IS NULL OR
          ${kickoff?.promptOverride ?? null}::text IN (r.prompt_override, m.content))
    )) END AND ${channelPolicyContributorsCurrent(Prisma.sql`
      r.drained_trigger_delivery_ids || ARRAY[r.trigger_delivery_id] || COALESCE(proof.trigger_delivery_ids, '{}')
    `)} AND ${kickoff ? policyRootForInput(kickoff) : Prisma.sql`TRUE`} AS allowed
    FROM runs r LEFT JOIN independent_run_admission_receipts proof ON proof.run_id = r.id
    WHERE r.id = ${runId}::uuid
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
const parentOwningTeam = channelOwningTeamIdSql(Prisma.raw('parent_channel'))
const reminderOrigin = Prisma.sql`
  CASE WHEN EXISTS (SELECT 1 FROM messages kickoff WHERE kickoff.id = origin.message_id
    AND kickoff.role = 'system' AND kickoff.metadata ? 'agentReminder')
    OR EXISTS (SELECT 1 FROM agent_trigger_deliveries delivery
      WHERE delivery.id = origin.delivery_id AND delivery.source = 'agent.reminder')
  THEN EXISTS (
    SELECT 1 FROM agent_trigger_deliveries delivery
    JOIN agent_triggers rule ON rule.id = delivery.trigger_id
    WHERE delivery.id = origin.delivery_id AND rule.id = origin.trigger_id AND rule.agent_id = origin.agent_id
      AND rule.target_channel_id = c.id AND rule.target_thread_id = t.id
      AND delivery.source = 'agent.reminder' AND delivery.payload->>'messageId' = origin.message_id::text
      AND delivery.payload->>'parentRunId' = origin.parent_id::text
      AND launch_delivery_is_current(delivery.id, rule.id)
  ) END
`
const launchOrigin = (selectedTeam: Prisma.Sql) => Prisma.sql`
  COALESCE(
    CASE WHEN c.system_channel_type = 'system_agent' AND origin.message_id IS NOT NULL THEN
      launch_global_brief_admission(origin.run_id, origin.agent_id, origin.actor_id, origin.message_id,
        origin.trigger_id, origin.delivery_id, origin.parent_id, t.id, c.id, c.organization_id, fence.cutoff)
    END,
    launch_mailbox_dispatch_admission(origin.agent_id, origin.actor_id, origin.message_id,
      origin.trigger_id, origin.delivery_id, t.id, c.id, c.organization_id, ${selectedTeam}),
    launch_bound_todo_admission(origin.agent_id, origin.actor_id, origin.message_id,
      origin.trigger_id, origin.delivery_id, t.id, c.id, c.organization_id, ${selectedTeam}),
    CASE WHEN EXISTS (
      SELECT 1 FROM agent_trigger_deliveries delivery WHERE delivery.id = origin.delivery_id
        AND delivery.source = 'explicit_human_start' AND delivery.payload->>'kind' IN ('computer_launch', 'integration_handoff')
    ) THEN
      launch_origin_is_admitted(origin.run_id, origin.agent_id, origin.principal_id, origin.actor_id,
        origin.message_id, origin.trigger_id, origin.delivery_id, NULL,
        t.id, c.id, c.organization_id, ${selectedTeam}, fence.cutoff)
    END,
    launch_task_set_room_mail_admission(origin.agent_id, origin.actor_id, origin.message_id,
      t.id, c.id, c.organization_id, ${selectedTeam}, fence.cutoff),
    CASE WHEN EXISTS (
      SELECT 1 FROM runs parent
      JOIN threads parent_thread ON parent_thread.id = parent.thread_id
      JOIN channels parent_channel ON parent_channel.id = parent_thread.channel_id
      WHERE parent.id = origin.parent_id AND parent.id IS DISTINCT FROM origin.run_id
        AND parent_channel.organization_id = c.organization_id AND ${parentOwningTeam} = ${selectedTeam}
        AND launch_run_has_evidence(parent.id, fence.cutoff) AND launch_run_contributors_current(parent.id)
    ) THEN true ELSE
      launch_origin_is_admitted(origin.run_id, origin.agent_id, origin.principal_id, origin.actor_id,
        origin.message_id, origin.trigger_id, origin.delivery_id, NULL,
        t.id, c.id, c.organization_id, c.team_id, fence.cutoff)
    END
  )
`

export const assertRunAdmission = async (
  db: Reader, input: {
    runId: string; agentId: string; threadId: string; messageId?: string | undefined;
    actorContext?: AdmissionActor
    interactive?: boolean | undefined
  },
  pendingSeq?: bigint,
  // A live reply can acquire a checkpoint after its queue permit was already consumed.
  writePermit: 'queue' | null = 'queue',
): Promise<void> => {
  const actor = input.actorContext?.actor
  const actorId = actor?.actorType === 'user' ? actor.actorId : null
  const [result] = await db.$queryRaw<{ allowed: boolean; conversationAllowed: boolean | null;
    reminderAllowed: boolean | null; taskSetParentCurrent: boolean; policyCurrent: boolean }[]>(Prisma.sql`
    SELECT chat.allowed AS "conversationAllowed", reminder.allowed AS "reminderAllowed",
    COALESCE(${workflowAgentAdmission(input)}, reminder.allowed, chat.allowed, (
      ${launchOrigin(Prisma.sql`run_scope.team_id`)}
      OR CASE WHEN delegation.target_run_id = r.id THEN
        launch_delegation_origin_is_admitted(r.id, delegation.id, fence.cutoff)
      ELSE false END
      OR (launch_run_has_evidence(r.id, fence.cutoff))
      OR (p.seq IS NOT NULL AND p.created_at < fence.cutoff)
    )) AND launch_run_contributors_current(r.id) AS allowed,
    launch_task_set_mail_parent_current(origin.message_id, t.id, r.agent_id, run_scope.team_id) AS "taskSetParentCurrent",
    ${policyRootForInput(input)}
      AND ${channelPolicyContributorsCurrent(Prisma.sql`r.drained_trigger_delivery_ids || ARRAY[r.trigger_delivery_id]`)}
      AS "policyCurrent"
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
        (r.trigger_message_id IS NOT DISTINCT FROM COALESCE(${input.messageId ?? null}::uuid, r.trigger_message_id)
          AND (p.seq IS NULL OR p.message_id = r.trigger_message_id OR p.todo_template_id IS NOT NULL)) AS matches_message,
        ${actorId}::text AS actor_id, COALESCE(p.message_id, r.trigger_message_id) AS message_id,
        r.trigger_id, r.trigger_delivery_id AS delivery_id,
        COALESCE(r.launch_parent_run_id, r.restart_of_run_id,
          r.continuation_of_run_id, delegation.parent_run_id) AS parent_id
    ) origin
    -- Keep the owning-team lookup out of each admission branch's plan.
    CROSS JOIN LATERAL (SELECT ${owningTeam} AS team_id OFFSET 0) run_scope
    CROSS JOIN LATERAL (SELECT ${reminderOrigin} AS allowed OFFSET 0) reminder
    LEFT JOIN LATERAL (${conversationStartAdmission(Prisma.sql`run_scope.team_id`,
      Prisma.sql`${input.actorContext?.tenant?.organizationId ?? null}::text`,
      Prisma.sql`${input.actorContext?.tenant?.teamId ?? null}::text`,
      Prisma.sql`${input.actorContext?.actionContext?.uoaIdentity?.subject ?? null}::text`,
      Prisma.sql`${input.actorContext?.actionContext?.effectiveUserId ?? null}::text`,
      Prisma.sql`origin.matches_message`)}) chat ON true
    WHERE r.id = ${input.runId}::uuid AND r.agent_id = ${input.agentId}::uuid
      AND r.thread_id = ${input.threadId}::uuid
  `)
  if (result?.conversationAllowed === false || result?.reminderAllowed === false
    || result?.taskSetParentCurrent === false || result?.policyCurrent === false
    || !admit(result?.allowed === true, input.runId)) {
    throw new IndependentRunAdmissionError()
  }
  await recordRunAdmission(db, input.runId, result?.allowed === true, writePermit)
}

// Shared with the sweep so rejected rows cannot fill its bounded candidate list.
export const pendingRunAdmissionJoins = Prisma.sql`
    JOIN agents pending_agent ON pending_agent.id = p.agent_id AND pending_agent.deleted_at IS NULL
    JOIN threads t ON t.id = p.thread_id AND t.channel_id = p.channel_id
    JOIN channels c ON c.id = t.channel_id
    -- The fence has a single true primary key. Bound the estimate even before
    -- ANALYZE, while still returning no admissions if the fence is absent.
    CROSS JOIN (SELECT cutoff FROM independent_run_admission_fence WHERE singleton LIMIT 1) fence
    CROSS JOIN LATERAL (
      SELECT NULL::uuid AS run_id, p.agent_id, p.principal_user_id AS principal_id, p.message_id,
        CASE WHEN p.actor_context #>> '{actor,actorType}' = 'user'
          THEN p.actor_context #>> '{actor,actorId}' END AS actor_id, p.trigger_id,
        p.trigger_delivery_id AS delivery_id, p.launch_parent_run_id AS parent_id
    ) origin
    CROSS JOIN LATERAL (SELECT ${reminderOrigin} AS allowed OFFSET 0) reminder
    LEFT JOIN LATERAL (${conversationStartAdmission(owningTeam,
      Prisma.sql`p.actor_context #>> '{tenant,organizationId}'`, Prisma.sql`p.actor_context #>> '{tenant,teamId}'`,
      Prisma.sql`p.actor_context #>> '{actionContext,uoaIdentity,subject}'`,
      Prisma.sql`p.actor_context #>> '{actionContext,effectiveUserId}'`)}) chat ON true
`
const pendingOriginIsAdmitted = Prisma.sql`COALESCE(reminder.allowed, chat.allowed, (p.created_at < fence.cutoff OR ${launchOrigin(owningTeam)}))`
const pendingContributorIsCurrent = Prisma.sql`
  chat.allowed IS DISTINCT FROM false AND reminder.allowed IS DISTINCT FROM false AND (p.trigger_delivery_id IS NULL OR
    launch_delivery_is_current(p.trigger_delivery_id, p.trigger_id))
  -- Keep the check correlated to the single parent. A hashed anti-join can
  -- otherwise evaluate the full contributor history of every unrelated run.
  AND (SELECT launch_run_contributors_current(parent.id) FROM runs parent
    WHERE parent.id = p.launch_parent_run_id) IS NOT FALSE
  AND launch_task_set_mail_parent_current(p.message_id, p.thread_id, p.agent_id, ${owningTeam})
`
const staleStandingDelivery = Prisma.sql`
  SELECT d.id
  FROM agent_trigger_deliveries d
  JOIN agent_triggers rule ON rule.id = d.trigger_id
  WHERE d.id = p.trigger_delivery_id AND rule.id = p.trigger_id
    AND ${standingWake} AND d.status IN ('pending', 'delivered')
    AND (d.launch_revision <> rule.launch_revision
      OR (d.source = 'agent.reminder' AND (
        NOT conversation_reminder_delivery_current(d.id)
        OR NOT COALESCE(launch_run_contributors_current(p.launch_parent_run_id), false)
      )))
`

export const pendingRunSweepAdmission = () => {
  const admitted = process.env.NESSIE_INDEPENDENT_RUN_ADMISSION_MODE === 'compare'
    ? pendingContributorIsCurrent
    : Prisma.sql`${pendingContributorIsCurrent} AND ${pendingOriginIsAdmitted}`
  return Prisma.sql`((${admitted}) OR (p.interactive AND p.trigger_id IS NULL AND p.trigger_delivery_id IS NULL
    AND p.launch_parent_run_id IS NULL AND p.mailbox_message_id IS NULL
    AND EXISTS (SELECT 1 FROM messages m WHERE m.id = p.message_id AND m.role = 'user'))
    OR (p.trigger_id IS NOT NULL AND p.trigger_delivery_id IS NOT NULL
    AND EXISTS (${staleStandingDelivery})))`
}

export const settleStalePendingTriggerDeliveries = async (
  tx: Prisma.TransactionClient, rejected: bigint[],
): Promise<void> => {
  // Preserve any adopted receipt, even after its run or workflow completes.
  await tx.$executeRaw(Prisma.sql`
    UPDATE agent_trigger_deliveries delivery
    SET status = 'skipped', next_retry_at = NULL, payload = ${skippedWakePayload},
      error_message = CASE WHEN delivery.source = 'agent.reminder' THEN 'reminder_authority_lapsed'
        ELSE 'trigger_paused' END
    FROM run_thread_pending_messages p
    WHERE p.seq IN (${Prisma.join(rejected)}) AND delivery.id = ANY(${waitingWakeIds})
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
  db: Reader, runId: string, verified: boolean, writeTarget: 'queue' | 'task_set_attempt' | null = 'queue',
  taskSetItemId?: string,
): Promise<void> => {
  const recorded = await db.$queryRaw<{ run_id: string }[]>(Prisma.sql`
    INSERT INTO independent_run_admission_receipts (run_id, verified, write_permit, nested_lineage, trigger_delivery_ids)
    SELECT r.id, ${verified}, ${writeTarget},
      CASE WHEN question_recovery.lineage IS NOT NULL THEN question_recovery.lineage
      WHEN reminder_delivery.id IS NOT NULL AND r.launch_parent_run_id = parent.id
      THEN jsonb_build_object(
        'deliveryId', reminder_delivery.id, 'triggerId', reminder_delivery.trigger_id,
        'rootDeliveryId', COALESCE(parent_receipt.nested_lineage->>'rootDeliveryId', parent.trigger_delivery_id::text),
        'rootTriggerId', COALESCE(parent_receipt.nested_lineage->>'rootTriggerId', parent.trigger_id::text),
        'parentDeliveryId', COALESCE(parent_receipt.nested_lineage->>'deliveryId', parent.trigger_delivery_id::text),
        'parentTriggerId', COALESCE(parent_receipt.nested_lineage->>'triggerId', parent.trigger_id::text),
        'parentRunId', parent.id,
        'responsibleSubject', reminder_delivery.payload->>'responsibleSubject',
        'originSubject', COALESCE(parent_receipt.nested_lineage->>'originSubject',
          reminder_delivery.payload->>'responsibleSubject'))
      WHEN r.continuation_of_run_id IS NOT NULL OR r.restart_of_run_id IS NOT NULL
        OR r.delegation_invocation_id IS NOT NULL OR r.launch_parent_run_id IS NOT NULL
        OR mail.peer_delegation_depth IS NOT NULL OR mail.workflow_step_run_id IS NOT NULL OR mail.task_set_id IS NOT NULL
        OR (mail.from_agent_id IS NOT NULL AND mail.trigger_delivery_id IS NULL) OR ${writeTarget} = 'task_set_attempt'
      THEN bind_nested_run_occurrence(r.id, r.agent_id, parent.id,
        CASE WHEN r.continuation_of_run_id IS NULL AND r.restart_of_run_id IS NULL THEN
          COALESCE(controller.trigger_delivery_id, r.task_set_controller_delivery_id, mail.task_set_controller_delivery_id)
        END,
        COALESCE(controller.admission_actor_context, controller.execution_actor_context, task_set.launch_origin),
        COALESCE(prior_attempt.run_id, prior_work.run_id),
        CASE WHEN prior_work.run_id IS NOT NULL THEN controller.execution_actor_context END,
        r.continuation_of_run_id IS NOT NULL, r.restart_of_run_id IS NOT NULL, r.trigger_delivery_id,
        run_channel.organization_id, ${verified})
      END,
      array_remove(r.drained_trigger_delivery_ids || ARRAY[r.trigger_delivery_id, controller.trigger_delivery_id,
        r.task_set_controller_delivery_id, mail.task_set_controller_delivery_id, parent.trigger_delivery_id]
        || COALESCE(parent.drained_trigger_delivery_ids, ARRAY[]::uuid[])
        || COALESCE(parent_receipt.trigger_delivery_ids, ARRAY[]::uuid[])
        || COALESCE(prior_receipt.trigger_delivery_ids, ARRAY[]::uuid[]), NULL)
    FROM runs r
    JOIN threads run_thread ON run_thread.id = r.thread_id
    JOIN channels run_channel ON run_channel.id = run_thread.channel_id
    LEFT JOIN messages kickoff ON kickoff.id = r.trigger_message_id AND kickoff.thread_id = r.thread_id
      AND kickoff.role = 'system'
    LEFT JOIN agent_mailbox_messages mail ON kickoff.client_message_id = 'mailbox:' || mail.id::text
      AND mail.to_agent_id = r.agent_id AND mail.organization_id = run_channel.organization_id
    LEFT JOIN task_set_items selected_item ON selected_item.id = ${taskSetItemId ?? null}::uuid
    LEFT JOIN LATERAL (SELECT attempt.run_id FROM task_set_attempts attempt
      WHERE attempt.item_id = selected_item.id ORDER BY attempt.number DESC LIMIT 1) prior_attempt ON true
    LEFT JOIN task_sets task_set ON task_set.id = COALESCE(selected_item.task_set_id, mail.task_set_id)
    LEFT JOIN workflow_step_runs step ON step.id = mail.workflow_step_run_id
      AND step.workflow_run_id = mail.workflow_run_id AND mail.trigger_delivery_id IS NULL
    LEFT JOIN workflow_runs controller ON controller.id = step.workflow_run_id
    LEFT JOIN workflow_runs prior_controller ON prior_controller.id = controller.retried_from_workflow_run_id
      AND prior_controller.installation_id = controller.installation_id
      AND prior_controller.organization_id = controller.organization_id
      AND prior_controller.trigger_delivery_id IS NOT DISTINCT FROM controller.trigger_delivery_id
      AND prior_controller.parent_run_id IS NOT DISTINCT FROM controller.parent_run_id
    LEFT JOIN workflow_step_runs prior_step ON prior_step.workflow_run_id = prior_controller.id
      AND prior_step.sequence = step.sequence AND prior_step.step_key = step.step_key
      AND prior_step.step_type = step.step_type
    LEFT JOIN LATERAL (
      SELECT (array_agg(previous.id))[1] AS run_id, count(*) AS matches
      FROM agent_mailbox_messages previous_mail
      JOIN messages previous_kickoff ON previous_kickoff.client_message_id = 'mailbox:' || previous_mail.id::text
        AND previous_kickoff.role = 'system' AND (previous_mail.thread_id IS NULL OR previous_mail.thread_id = previous_kickoff.thread_id)
      JOIN threads previous_thread ON previous_thread.id = previous_kickoff.thread_id AND previous_thread.channel_id = previous_mail.channel_id
      JOIN runs previous ON previous.trigger_message_id = previous_kickoff.id AND previous.thread_id = previous_kickoff.thread_id
        AND previous.agent_id = previous_mail.to_agent_id AND previous.continuation_of_run_id IS NULL AND previous.restart_of_run_id IS NULL
      WHERE previous_mail.workflow_step_run_id = prior_step.id AND previous_mail.workflow_run_id = prior_controller.id
        AND previous_mail.organization_id = controller.organization_id
    ) prior_work ON prior_step.id IS NOT NULL
    LEFT JOIN independent_run_admission_receipts prior_receipt
      ON prior_receipt.run_id = COALESCE(prior_attempt.run_id, prior_work.run_id)
    LEFT JOIN agent_delegations delegation ON delegation.id = r.delegation_invocation_id
      AND (delegation.target_run_id = r.id OR delegation.continuation_run_id = r.id)
    LEFT JOIN plans plan ON plan.id = COALESCE(controller.plan_id, mail.plan_id)
      AND plan.organization_id = run_channel.organization_id
    LEFT JOIN plan_steps plan_step ON plan_step.id = COALESCE(controller.plan_step_id, mail.plan_step_id)
      AND plan_step.plan_id = plan.id
    LEFT JOIN runs parent ON parent.id = COALESCE(r.continuation_of_run_id, r.restart_of_run_id,
      r.launch_parent_run_id, delegation.parent_run_id, controller.parent_run_id,
      CASE WHEN plan_step.id IS NOT NULL THEN plan.run_id END,
      launch_task_set_parent_run(mail.task_set_id, ${runOwningTeam}))
    LEFT JOIN independent_run_admission_receipts parent_receipt ON parent_receipt.run_id = parent.id
      AND parent_receipt.verified
    LEFT JOIN agent_trigger_deliveries reminder_delivery ON reminder_delivery.id = r.trigger_delivery_id
      AND reminder_delivery.source = 'agent.reminder' AND conversation_reminder_delivery_current(reminder_delivery.id)
    -- An empty, issuer-denied Clients answer can retry inside its original occurrence.
    -- A deliberate restart still needs its own explicit human receipt.
    LEFT JOIN LATERAL (
      SELECT jsonb_build_object('deliveryId', delivery.id, 'triggerId', trigger.id,
        'rootDeliveryId', delivery.id, 'rootTriggerId', trigger.id,
        'parentDeliveryId', delivery.id, 'parentTriggerId', trigger.id, 'parentRunId', parent.id,
        'originSubject', subject.value, 'responsibleSubject', subject.value) AS lineage
      FROM comms_questions question
      JOIN agent_trigger_deliveries delivery ON delivery.id = parent.trigger_delivery_id
        AND delivery.source = 'clients.reply' AND delivery.status = 'delivered'
        AND delivery.dedupe_key = 'answer:' || question.id::text
        AND delivery.payload->>'questionId' = question.id::text
        AND delivery.payload->>'endpointId' = question.endpoint_id::text
        AND delivery.payload->>'conversationId' = question.conversation_id::text
      JOIN agent_triggers trigger ON trigger.id = parent.trigger_id AND trigger.id = delivery.trigger_id
        AND trigger.agent_id = r.agent_id
      JOIN comms_endpoint_agent_access access ON access.agent_id = r.agent_id AND access.endpoint_id = question.endpoint_id
        AND trigger.managed_source_key = 'clients.reply:' || access.id::text
        AND delivery.payload->>'actorId' = access.granted_by_user_id::text
      JOIN organizations org ON org.id = run_channel.organization_id
      JOIN users sponsor ON sponsor.id = access.granted_by_user_id
      CROSS JOIN LATERAL (SELECT CASE WHEN org.external_org_id IS NULL THEN sponsor.id::text
        WHEN sponsor.uoa_sub = delivery.payload->>'uoaSubject' THEN sponsor.uoa_sub END AS value) subject
      WHERE ${verified} AND parent_receipt.verified AND r.restart_of_run_id = parent.id
        AND r.trigger_delivery_id IS NULL AND r.trigger_id IS NULL
        AND r.trigger_message_id = parent.trigger_message_id AND r.thread_id = parent.thread_id
        AND r.agent_id = parent.agent_id AND parent.status = 'failed'
        AND parent.restart_of_run_id IS NULL AND parent.continuation_of_run_id IS NULL
        AND parent.context_view_revision = 0 AND parent.context_view IS NULL
        AND parent.cancel_requested_at IS NULL AND parent.goal_owner_kind IS NULL AND parent.goal_owner_id IS NULL
        AND parent.delegation_invocation_id IS NULL AND parent.delegation_root_run_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM run_checkpoints WHERE run_id = parent.id)
        AND NOT EXISTS (SELECT 1 FROM run_worker_contexts WHERE run_id = parent.id)
        AND NOT EXISTS (SELECT 1 FROM run_invocations WHERE run_id = parent.id)
        AND NOT EXISTS (SELECT 1 FROM local_inference_attempts WHERE run_id = parent.id)
        AND NOT EXISTS (SELECT 1 FROM tool_calls WHERE run_id = parent.id)
        AND NOT EXISTS (SELECT 1 FROM run_tool_effects WHERE run_id = parent.id)
        AND NOT EXISTS (SELECT 1 FROM run_thinking_chunks WHERE run_id = parent.id)
        AND question.answer_kickoff_message_id = kickoff.id AND question.agent_id = r.agent_id
        AND question.answered_at IS NOT NULL AND question.answer_note_id IS NOT NULL
        AND delivery.payload->>'organizationId' = org.id::text
        AND delivery.payload->>'teamId' = ${runOwningTeam}::text
        AND subject.value IS NOT NULL AND launch_delivery_is_current(delivery.id, trigger.id)
        AND EXISTS (SELECT 1 FROM tasks task JOIN task_events event ON event.task_id = task.id
          WHERE task.run_id = parent.id AND event.event_type = 'run.failed'
            AND event.payload->>'message' = 'UOA_AUTHORIZATION_DENIED')
    ) question_recovery ON true
    LEFT JOIN threads source_thread ON source_thread.id = parent.thread_id
    LEFT JOIN channels source_channel ON source_channel.id = source_thread.channel_id
    WHERE r.id = ${runId}::uuid
      AND (prior_step.id IS NULL OR (prior_work.matches <= 1
        AND (prior_step.agent_run_id IS NULL OR prior_step.agent_run_id = prior_work.run_id)
        AND (prior_work.run_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM agent_mailbox_messages delivered
          WHERE delivered.workflow_step_run_id = prior_step.id AND delivered.status = 'delivered'))))
      AND (mail.originating_run_id IS NULL OR r.restart_of_run_id IS NOT NULL OR r.continuation_of_run_id IS NOT NULL
        OR mail.originating_run_id = r.launch_parent_run_id)
      AND (parent.id IS NULL OR (source_channel.organization_id = run_channel.organization_id
        AND ${channelOwningTeamIdSql(Prisma.raw('source_channel'))} = ${runOwningTeam}))
      AND ((r.continuation_of_run_id IS NULL AND r.restart_of_run_id IS NULL) OR (
        parent.thread_id = r.thread_id AND parent.agent_id = r.agent_id
        AND parent.principal_user_id IS NOT DISTINCT FROM r.principal_user_id))
      AND launch_task_set_parent_binding_current(mail.task_set_id, ${runOwningTeam})
    ON CONFLICT (run_id) DO UPDATE SET
      verified = independent_run_admission_receipts.verified OR EXCLUDED.verified,
      write_permit = EXCLUDED.write_permit,
      nested_lineage = COALESCE(independent_run_admission_receipts.nested_lineage, EXCLUDED.nested_lineage),
      trigger_delivery_ids = ARRAY(SELECT DISTINCT unnest(
        independent_run_admission_receipts.trigger_delivery_ids || EXCLUDED.trigger_delivery_ids))
    RETURNING run_id
  `).catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.meta?.['code'] === 'N5101') {
      throw new IndependentRunAdmissionError()
    }
    throw error
  })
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
