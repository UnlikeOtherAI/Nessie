import { claimCheckpointForRun, ResumeRollback, type PrepareCheckpointEvidence, type VerifyCheckpointEvidence } from './run-checkpoint-claim.js'
import { isPersonalGuestBookingPurpose, personalGuestBookingKind } from './personal-guest-booking.js'
import { transferClientsServiceRunBinding } from './clients-service-run-binding.js'
import { resumeOrdinaryRootPause } from './goal-budget.js'
import { inheritRunContextFields } from './run-continuation-context.js'
import { admitGoalResume } from './goal-resume.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { privateTicketOwnerGrantForActor, type PrivateTicketOwnerGrant, resolvePrivateTicketWorkAuthority, canUserReadRunDerivedRecord } from '@nessie/runtime'
import { enqueueRunExecution, isThreadRunSlotBusy } from '@nessie/db'
import {
  AuthorizedActionContextSchema,
  parseAgentId,
  parseChannelId,
  parseRunId,
  parseTaskId,
  parseThreadId,
  parseUserId,
  UserIdSchema,
  withActionContext,
  withDelegatedSystemDmIdentity,
  restoreActorAuthorityReference,
  type AuthorizedActionContext,
  type RunExecuteJobPayload,
} from '@nessie/schemas'

/**
 * Bringing a stopped run back — the one implementation.
 *
 * Three things stop a run that a person can then restart: a tool approval, an
 * interactive card, and a stop with saved work the person presses Continue on.
 * Resuming is the same sequence in all three: terminalize the parked run (when
 * it is still parked), check the thread slot, claim its checkpoint set-once,
 * create the continuation, its task and its `run.continued` event, and enqueue.
 * Shared so the claim-once discipline cannot be got subtly wrong in a second
 * copy; each caller supplies its own parked status, provenance and queue key.
 *
 * The Continue press differs in exactly two ways, and both are seams here
 * rather than a second copy: its run is already terminal (`suspendedStatus:
 * null`), and it must pass an entitlement gate before the one-shot claim
 * (`entitledToClaim`).
 */

export { claimCheckpointForRun, CheckpointEvidenceUnavailable, ResumeRollback, type RunResumeFailure,
  type PrepareCheckpointEvidence, type VerifyCheckpointEvidence } from './run-checkpoint-claim.js'

/**
 * The caller's own pre-claim gate said no.
 *
 * Deliberately not a `ResumeRollback` reason: `RunResumeFailure` is the set the
 * approval effect renders, and only a caller that passed `entitledToClaim` can
 * ever see this. It still aborts the transaction, so nothing is claimed.
 */
export class ResumeNotEntitled extends Error {
  constructor() {
    super('not_entitled')
  }
}

export type ResumedRun = { runId: string; taskId: string }

export const resumeSuspendedRun = async (
  tx: Prisma.TransactionClient,
  input: {
    /** Extra fields merged onto the continuation's actor context (an approval proof). */
    actorContextExtra?: Record<string, unknown>
    /** Prepared from the work record original source outside this transaction. */
    ownerGrant?: PrivateTicketOwnerGrant
    /** The decision a DeepCRM approval continuation re-issues its parked call with. */
    deepCrmContinuation?: RunExecuteJobPayload['deepCrmContinuation']
    /**
     * Pre-claim entitlement gate, evaluated before anything is written.
     *
     * The Continue press is the one caller that has it: channel access is the
     * right gate for *starting* a run, but the checkpoint carries the stopped
     * run's work state and claiming it is one-shot, so someone who cannot read
     * that run's sources would consume the entitled person's resume and get a
     * run that withholds the notes from itself anyway.
     */
    entitledToClaim?: () => Promise<boolean>
    /** Check the exact locked note for the actor the queued job will use. A refusal rolls back the claim. */
    admitNarrative?: VerifyCheckpointEvidence
    /** Provenance merged into the `run.continued` TaskEvent payload. */
    eventPayload?: Record<string, Prisma.InputJsonValue>
    interactive: boolean
    organizationId: string
    /**
     * Calls the continuation makes before it asks the model anything: a
     * DeepCRM approval's frozen call, `approval:<id>`, re-issued once.
     */
    preparedToolCalls?: RunExecuteJobPayload['preparedToolCalls']
    /** The enqueue-time actor context captured when the run suspended. */
    resumeActorContext: AuthorizedActionContext
    /**
     * The person whose press this is — the Continue presser, the card's
     * respondent, the approval's resolver — or null when none is known.
     * Required, so a new caller has to say. For a card or an approval it is
     * not `resumeActorContext`'s actor: that is whoever the parked run acted
     * as, and an executor conversation lease must not carry into a run
     * somebody else brought back (`resumedByUserId` on the job).
     */
    resumedByUserId: string | null
    /**
     * The parked run, and the status it must still be in — or `null` when the
     * run already reached a terminal state (the Continue press), in which case
     * there is nothing to terminalize and no status to re-assert.
     */
    runId: string
    suspendedStatus: 'waiting_approval' | 'waiting_input' | null
    /** Namespaces the idempotency key, e.g. `run:card`. */
    queueKeyPrefix: string
    /** The trigger message the continuation replays; must match the parked run's. */
    triggerMessageId: string
  },
): Promise<ResumedRun> => {
  if (input.entitledToClaim && !(await input.entitledToClaim())) {
    throw new ResumeNotEntitled()
  }

  const run = await tx.run.findFirst({
    select: {
      goalOwnerKind: true, goalOwnerId: true, goalRevision: true, goalBudgetRootRunId: true,
      personalInferenceSnapshot: true,
      authorizationOrigin: true,
      authorityCapturePending: true,
      agentId: true,
      ticketWorkId: true,
      triggerId: true,
      contextStrategy: true,
      contextPolicyRevision: true,
      delegationRootRunId: true,
      delegationInvocationId: true,
      delegationDepth: true,
      outcomeJobId: true,
      outcomeProfileRevisionId: true,
      outcomeModelProvider: true,
      outcomeModel: true,
      organisationModelPin: true,
      modelSubscriptionId: true,
      modelSubscriptionEpoch: true,
      modelFundingVersion: true,
      modelSubscriptionModel: true,
      localInferenceBindingId: true,
      localInferenceBindingRevision: true,
      localInferenceHostEpoch: true,
      localInferenceHostId: true,
      localInferenceModelDigest: true,
      modelContextWindowTokens: true,
      principalUserId: true,
      replyPlacement: true,
      promptOverride: true,
      thread: {
        select: {
          channelId: true,
          channel: { select: { systemChannelType: true, organization: { select: { externalOrgId: true } } } },
        },
      },
      threadId: true,
      triggerMessageId: true,
    },
    where: { id: input.runId, thread: { channel: { organizationId: input.organizationId } } },
  })
  if (!run || !run.triggerMessageId || run.triggerMessageId !== input.triggerMessageId) {
    throw new ResumeRollback('invalid_resume_state')
  }
  const original = AuthorizedActionContextSchema.safeParse(run.authorizationOrigin)
  if (run.thread.channel.organization.externalOrgId && (run.authorityCapturePending || !original.success)) {
    throw new ResumeRollback('invalid_resume_state')
  }
  const originalHumanId = original.success ? original.data.actionContext.effectiveUserId
    ?? (original.data.actor.actorType === 'user' ? original.data.actor.actorId : undefined) : undefined
  if (run.principalUserId && originalHumanId && run.principalUserId !== originalHumanId) {
    throw new ResumeRollback('invalid_resume_state')
  }
  const resumeActor = original.success
    ? restoreActorAuthorityReference(input.resumeActorContext, original.data) : input.resumeActorContext
  if (run.ticketWorkId) {
    const agent = await tx.agent.findUnique({ where: { id: run.agentId }, select: { visibility: true } })
    if (agent?.visibility === 'private') {
      const work = await tx.agentTicketWork.findUnique({ where: { id: run.ticketWorkId },
        select: { organizationId: true, taskId: true } })
      if (!work || !await resolvePrivateTicketWorkAuthority(tx, {
        organizationId: work.organizationId, agentId: run.agentId, runId: input.runId,
        threadId: run.threadId, ticketWorkId: run.ticketWorkId, taskId: work.taskId, mode: 'resume',
      }, { ownerGrant: input.ownerGrant ?? privateTicketOwnerGrantForActor(input.resumeActorContext) })) throw new ResumeRollback('invalid_resume_state')
    }
  }
  let goalBinding
  try {
    goalBinding = await admitGoalResume(tx, run,
      typeof input.eventPayload?.fromApprovalId === 'string' ? input.eventPayload.fromApprovalId
        : typeof input.eventPayload?.fromCardId === 'string' ? input.eventPayload.fromCardId : undefined)
  } catch { throw new ResumeRollback('run_not_waiting') }
  if (run.delegationRootRunId) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`agent-delegation:${run.delegationRootRunId}`}, 0))`
    const root = await tx.run.findFirst({
      where: { id: run.delegationRootRunId, cancelRequestedAt: null, status: { not: 'cancelled' } },
      select: { id: true },
    })
    const invocation = run.delegationInvocationId
      ? await tx.agentDelegation.findFirst({
        where: {
          id: run.delegationInvocationId, organizationId: input.organizationId, targetRunId: input.runId,
          status: { in: ['queued', 'working', 'awaiting_input'] },
        },
        select: { id: true },
      }) : null
    if (!root || run.delegationInvocationId && !invocation) throw new ResumeRollback('invalid_resume_state')
  }
  const message = await tx.message.findUnique({
    select: { content: true, id: true },
    where: { id: input.triggerMessageId },
  })
  if (!message) throw new ResumeRollback('invalid_resume_state')

  // Terminalize before the slot check, or the run would be found busy by
  // itself. A run that is already terminal (`suspendedStatus: null`) skips
  // this: there is no parked state to claim, and the slot check below is what
  // rejects a continue into a thread that has since started working again.
  if (input.suspendedStatus !== null) {
    const terminalized = await tx.run.updateMany({
      data: { finishedAt: new Date(), status: 'completed' },
      where: { id: input.runId, status: input.suspendedStatus },
    })
    if (terminalized.count !== 1) throw new ResumeRollback('run_not_waiting')
  }

  if (
    await isThreadRunSlotBusy(tx, {
      agentId: run.agentId,
      ...(run.principalUserId ? { principalUserId: run.principalUserId } : {}),
      threadId: run.threadId,
    })
  ) {
    throw new ResumeRollback('busy')
  }

  const checkpoint = await tx.runCheckpoint.findUnique({
    select: { consumedByRunId: true, id: true, reason: true, sources: true },
    where: { runId: input.runId },
  })
  if (!checkpoint || checkpoint.consumedByRunId !== null) {
    throw new ResumeRollback('already_resumed')
  }

  const continuation = await tx.run.create({
    data: {
      ...inheritRunContextFields(run, input.runId),
      ...goalBinding,
      agentId: run.agentId,
      continuationOfRunId: input.runId,
      ...(run.delegationRootRunId ? {
        delegationRootRunId: run.delegationRootRunId,
        delegationInvocationId: run.delegationInvocationId,
        delegationDepth: run.delegationDepth,
      } : {}),
      principalUserId: run.principalUserId,
      replyPlacement: run.replyPlacement,
      promptOverride: run.promptOverride ?? null,
      status: 'pending',
      threadId: run.threadId,
      triggerMessageId: message.id,
    },
    select: { id: true },
  })
  const task = await tx.task.create({
    data: {
      agentId: run.agentId,
      organizationId: input.organizationId,
      purpose: message.content.slice(0, 200),
      runId: continuation.id,
      status: 'inbox',
    },
    select: { id: true },
  })
  await tx.taskEvent.create({
    data: {
      eventType: 'run.continued',
      payload: {
        ...(input.eventPayload ?? {}),
        auto: false,
        continuationOfRunId: input.runId,
        fromCheckpointId: checkpoint.id,
        runId: continuation.id,
      },
      taskId: task.id,
    },
  })

  // The resumed run inherits the parked run's enqueue-time actor context, so a
  // correctly-stamped original stays correct. Re-asserting the destination's
  // own rule is what keeps it correct when the original was not: a `wait: true`
  // card is literally the run an unstamped card press would have produced.
  //
  // Wrapping order, settled here once because the two callers used to disagree
  // about it: the system-DM delegation is applied *first*, then the run's own
  // action fields. Both write `actionContext.effectiveUserId`, and the later
  // wrap wins — so a PA shared-channel presence keeps its own principal, while
  // an ordinary single-member system DM falls back to the person acting.
  // Without the delegated stamp a continued Agent Designer run loses every
  // identity-delegated tool the original had
  // (`worker/src/run/delegated-identity.ts`); without the principal landing
  // last, a PA presence's continuation would be attributed to whoever pressed.
  const clientsServiceRequestId = await transferClientsServiceRunBinding(tx, {
    actor: resumeActor, organizationId: input.organizationId, agentId: run.agentId, threadId: run.threadId,
    runId: input.runId, continuationId: continuation.id,
  })
  const actorContext = AuthorizedActionContextSchema.parse({
    ...withActionContext(
      withDelegatedSystemDmIdentity(resumeActor, {
        systemChannelType: run.thread.channel.systemChannelType,
      }),
      {
        agentId: parseAgentId(run.agentId),
        channelId: parseChannelId(run.thread.channelId),
        ...(clientsServiceRequestId ? { clientsServiceRequestId } : {}),
        ...(run.principalUserId
          ? { effectiveUserId: parseUserId(run.principalUserId) }
          : {}),
        taskId: parseTaskId(task.id),
        threadId: parseThreadId(run.threadId),
      },
    ),
    ...(input.actorContextExtra ?? {}),
  })
  const pressedBy = UserIdSchema.safeParse(input.resumedByUserId)
  if (actorContext.tenant.organizationId !== input.organizationId) throw new ResumeRollback('invalid_resume_state')
  const verify = input.admitNarrative
  const claimed = await claimCheckpointForRun(tx, checkpoint, continuation.id,
    verify && (receipts => verify(tx, receipts, actorContext)))
  if (!claimed) {
    throw new ResumeRollback('already_resumed')
  }
  await transferPersonalSmsRunBinding(tx, { organizationId: input.organizationId,
    purpose: input.resumeActorContext.actionContext.purpose, agentId: run.agentId,
    threadId: run.threadId, runId: input.runId, continuationId: continuation.id })
  // Transfer the owner atomically with the continuation. Expired sessions stay
  // on the parked run for the reaper to capture and release; they cannot be driven.
  await tx.cloudBrowserSession.updateMany({
    where: { runId: input.runId, status: { in: ['allocating', 'active'] }, expiresAt: { gt: new Date() } },
    data: { runId: continuation.id },
  })
  if (run.delegationInvocationId) {
    await tx.agentDelegation.update({
      where: { id: run.delegationInvocationId },
      data: { targetRunId: continuation.id, status: 'working' },
    })
  }

  if (checkpoint.reason === 'paused') await resumeOrdinaryRootPause(tx,
    run.goalBudgetRootRunId ?? run.delegationRootRunId ?? input.runId, input.runId)

  const queued = await enqueueRunExecution(
    tx,
    {
      actorContext,
      agentId: parseAgentId(run.agentId),
      ...(run.principalUserId ? { principalUserId: run.principalUserId } : {}),
      interactive: run.delegationRootRunId || actorContext.actionContext.purpose === 'channel.policy'
        ? false : input.interactive,
      messageId: message.id,
      ...(run.promptOverride ? { promptOverride: run.promptOverride } : {}),
      ...(input.preparedToolCalls ? { preparedToolCalls: input.preparedToolCalls } : {}),
      ...(input.deepCrmContinuation ? { deepCrmContinuation: input.deepCrmContinuation } : {}),
      // A resolver id that is not a uuid (a service actor) leaves it unset
      // rather than failing the resume; unset never carries a lease.
      ...(pressedBy.success ? { resumedByUserId: pressedBy.data } : {}),
      runId: parseRunId(continuation.id),
      taskId: parseTaskId(task.id),
      threadId: parseThreadId(run.threadId),
    },
    `${input.queueKeyPrefix}:${continuation.id}`,
  )
  if (!queued) throw new Error('Run continuation enqueue conflict')

  return { runId: continuation.id, taskId: task.id }
}

/** Goal Resume claims only user-paused helper checkpoints through the same core. */
export const resumeGoalPausedHelpers = async (prisma: PrismaClient, input: {
  goalBudgetRootRunId: string; actorContext: AuthorizedActionContext; prepareEvidence?: PrepareCheckpointEvidence
}): Promise<{ resumed: string[]; blocked: string[] }> => {
  const candidates = await prisma.agentDelegation.findMany({ where: {
    organizationId: input.actorContext.tenant.organizationId,
    parentRun: { goalBudgetRootRunId: input.goalBudgetRootRunId },
    deliveredAt: null, status: { notIn: ['failed', 'cancelled'] },
    targetRun: { goalBudgetRootRunId: input.goalBudgetRootRunId, status: 'completed',
      pauseRequestedAt: { not: null }, cancelRequestedAt: null,
      checkpoint: { reason: 'paused', consumedByRunId: null } },
  }, select: { id: true, targetRunId: true, actorContext: true } })
  const result = { resumed: [] as string[], blocked: [] as string[] }
  for (const candidate of candidates) {
    try {
      const admitNarrative = candidate.targetRunId && input.prepareEvidence
        ? await input.prepareEvidence(candidate.targetRunId,
          AuthorizedActionContextSchema.parse(candidate.actorContext))
        : undefined
      const resumed = await prisma.$transaction(async (tx) => {
        const root = await tx.run.findUniqueOrThrow({ where: { id: input.goalBudgetRootRunId } })
        if (!root.goalOwnerKind || !root.goalOwnerId) throw new ResumeNotEntitled()
        await admitGoalResume(tx, root)
        const record = await tx.agentDelegation.findUniqueOrThrow({ where: { id: candidate.id },
          include: { targetRun: { include: { checkpoint: true } } } })
        const target = record.targetRun
        if (!target || target.id !== candidate.targetRunId || target.goalBudgetRootRunId !== root.id || target.status !== 'completed'
          || !target.pauseRequestedAt || target.cancelRequestedAt || record.deliveredAt
          || ['failed', 'cancelled'].includes(record.status) || target.checkpoint?.reason !== 'paused'
          || target.checkpoint.consumedByRunId || !target.triggerMessageId) throw new ResumeRollback('already_resumed')
        const continuation = await resumeSuspendedRun(tx, {
          admitNarrative, organizationId: record.organizationId, runId: target.id, suspendedStatus: null,
          triggerMessageId: target.triggerMessageId, interactive: false,
          resumedByUserId: input.actorContext.actor.actorId,
          resumeActorContext: AuthorizedActionContextSchema.parse(record.actorContext),
          queueKeyPrefix: 'run:goal-helper-resume',
          eventPayload: { workerAssignmentId: record.id, goalBudgetRootRunId: root.id,
            ...(record.workerResult === null ? {} : { previousWorkerReceipt: record.workerResult }) },
          entitledToClaim: () => canUserReadRunDerivedRecord(tx, {
            organizationId: record.organizationId, runId: target.id, userId: input.actorContext.actor.actorId,
            uoaIdentity: input.actorContext.actionContext.uoaIdentity,
          }),
        })
        await tx.agentDelegation.update({ where: { id: record.id }, data: {
          targetRunId: continuation.runId, status: 'working', finishedAt: null, resultText: null,
          workerResult: Prisma.DbNull,
        } })
        return continuation.runId
      })
      result.resumed.push(resumed)
    } catch (error) {
      if (!(error instanceof ResumeRollback || error instanceof ResumeNotEntitled)) throw error
      result.blocked.push(candidate.id)
    }
  }
  return result
}


/** Called only inside the canonical one-use checkpoint transaction. */
export const transferPersonalSmsRunBinding = async (tx: Prisma.TransactionClient, input: {
  organizationId: string; purpose?: string; agentId: string; threadId: string
  runId: string; continuationId: string
}): Promise<void> => {
  if (input.purpose !== 'personal_sms.owner' && !isPersonalGuestBookingPurpose(input.purpose)) return
  const operation = await tx.smsOperation.findFirst({ where: {
    organizationId: input.organizationId,
    kind: input.purpose === 'personal_sms.owner' ? 'personal_inference' : personalGuestBookingKind(input.purpose),
    input: { path: ['runId'], equals: input.runId },
  } })
  const binding = operation?.input as Record<string, Prisma.InputJsonValue> | undefined
  if (!operation || !binding || binding.agentId !== input.agentId || binding.threadId !== input.threadId) {
    throw new ResumeRollback('invalid_resume_state')
  }
  await tx.smsOperation.update({ where: { id: operation.id }, data: {
    input: { ...binding, rootRunId: binding.rootRunId ?? input.runId, runId: input.continuationId },
  } })
}
