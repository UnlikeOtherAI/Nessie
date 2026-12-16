import type { PrismaClient } from '@prisma/client'
import {
  privateTicketOwnerGrantForActor, resolvePrivateTicketWorkAuthority, exponentialBackoffMs,
  type HumanAuthorityAdmission, type PgRealtimeTransport,
} from '@nessie/runtime'
import { CheckpointEvidenceUnavailable, claimCheckpointForRun, inheritRunContextFields, runContinuationContextSelect } from '@nessie/team-admin'
import {
  CLIENTS_SERVICE_PURPOSE,
  parseAgentId,
  parseChannelId,
  parseRunId,
  parseTaskId,
  parseThreadId,
  RUN_AUTO_CONTINUATION_TOPIC,
  withActionContext,
  type RunAutoContinuationJobPayload,
  type RunExecuteJobPayload,
} from '@nessie/schemas'
import { recoverReturnNotice } from '../delegation/return-recovery.js'
import { returnAssignmentId } from '../delegation/return-eligibility.js'
import { returnAlreadySettled } from '../delegation/conversation-return.js'
import { assertContinuationSource } from './continuation-authority.js'
import { consumePreparedWorkerAuthority, createWorkerHumanAuthority } from '../human-authority.js'
import { enqueueQueueJob, enqueueRunExecution } from '../../queue.js'
import { isThreadRunSlotBusy, lockThreadRunSlot } from '../thread-serialization.js'
import { checkpointEvidenceFor } from '../../checkpoint-admission.js'
import type { ExecutionDependencies, RunContext } from './types.js'

// Non-interactive continuation (spec §5).
//
// A trigger, schedule, workflow, or drained batch has nobody to ask "shall I
// keep going?", so the worker answers for it: the checkpointed work is picked
// up by a fresh run for as long as each run makes progress. A run that
// stopped without calling a single tool made none, so its checkpoint waits
// for a person's Continue press or reply instead of starting another run that
// would stop the same way. A Goal's runs follow the same rule: a goal-bound run
// continues even from a live turn, but only after progress. No generation
// count ends the chain. Any other interactive run never auto-continues — it
// stops and offers the affordance.

// A live human conversational turn is the ONLY interactive case; automation
// leaves `interactive` unset.
export const isInteractiveRun = (payload: RunExecuteJobPayload): boolean =>
  payload.interactive === true

export const shouldAutoContinue = (input: {
  /**
   * The stopped run called at least one tool (every write is one), so a fresh
   * run is not a replay of the same stop.
   */
  madeProgress: boolean
  goalBound?: boolean
  payload: RunExecuteJobPayload
}): boolean =>
  // A customer service request is bound to one run, whose end settles it: a
  // continuation would hold none of the service's capability.
  input.payload.actorContext?.actionContext.purpose !== CLIENTS_SERVICE_PURPOSE
  && input.madeProgress
  && (input.goalBound === true || !isInteractiveRun(input.payload))

// How many times a continuation tries for a busy slot before it leaves the
// stopped work to a person's Continue press or reply, and how long it waits
// between tries: 15 s doubling to at most 5 min, about 45 min in all.
const AUTO_CONTINUATION_ATTEMPTS = 12
const autoContinuationWaitMs = (attempt: number): number =>
  exponentialBackoffMs({ attempt: attempt - 1, baseMs: 15_000, capMs: 5 * 60_000 })

const deferAutoContinuation = async (
  db: Pick<PrismaClient, '$executeRaw'>, continuation: RunAutoContinuationJobPayload,
): Promise<null> => {
  if (continuation.attempt < AUTO_CONTINUATION_ATTEMPTS) {
    const attempt = continuation.attempt + 1
    await enqueueQueueJob(db, {
      delayMs: autoContinuationWaitMs(continuation.attempt),
      idempotencyKey: `run:continue:wait:${continuation.checkpointId}:${attempt}`,
      payload: { ...continuation, attempt },
      topic: RUN_AUTO_CONTINUATION_TOPIC,
    })
  } else {
    console.warn(`[worker] run ${continuation.stoppedRun.id} stopped waiting to auto-continue; `
      + 'its checkpoint stays for a Continue press or reply')
  }
  return null
}

/** The continuation a stopped run plans for itself, from its own job and context. */
export const autoContinuationPayload = (
  payload: RunExecuteJobPayload, context: RunContext, checkpointId: string,
): RunAutoContinuationJobPayload => ({
  attempt: 1,
  checkpointId,
  source: payload,
  stoppedRun: {
    agentId: context.agent.id,
    channelId: context.channel.id,
    id: context.run.id,
    organizationId: context.channel.organizationId,
    principalUserId: context.run.principalUserId ?? null,
    replyPlacement: context.run.replyPlacement,
    threadId: context.run.threadId,
  },
})

export const enqueueAutoContinuation = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext, input: { checkpointId: string },
): Promise<string | null> => startAutoContinuation(deps.prisma,
  autoContinuationPayload(payload, context, input.checkpointId), deps.humanAuthorityAdmission, deps.realtimeTransport)

/**
 * Start the continuation run: run + task + queue job + checkpoint claim in one
 * transaction, mirroring every other run-creation path.
 *
 * Returns null when it does not start now. A checkpoint someone already
 * resumed — a Continue press, or a reply from a person who may read it — has
 * nothing left to continue. A taken (agent, thread) slot is waited for: the
 * continuation queues itself again (`RUN_AUTO_CONTINUATION_TOPIC`) rather
 * than leaving the stopped work to whichever run holds the slot, which picks
 * up no checkpoint it was not handed (`loadRunCheckpointForRun`). The
 * per-(agent, thread) single-run invariant is never broken to force one.
 */
export const startAutoContinuation = async (
  prisma: PrismaClient,
  continuation: RunAutoContinuationJobPayload,
  humanAuthorityAdmission?: HumanAuthorityAdmission,
  realtimeTransport?: PgRealtimeTransport,
): Promise<string | null> => {
  const originalActor = structuredClone(continuation.source.actorContext)
  await assertContinuationSource(prisma, continuation)
  const prepared = await createWorkerHumanAuthority({ prisma, humanAuthorityAdmission }, originalActor)()
  let coordinator = false
  const result = await prisma.$transaction(async (tx) => {
    // Keep the existing claim/drain lock order before source/custody row locks.
    await lockThreadRunSlot(tx, { agentId: continuation.stoppedRun.agentId,
      threadId: continuation.stoppedRun.threadId,
      ...(continuation.stoppedRun.principalUserId
        ? { principalUserId: continuation.stoppedRun.principalUserId } : {}) })
    await assertContinuationSource(tx, continuation, true)
    await consumePreparedWorkerAuthority(tx, originalActor, prepared)
    const { source, stoppedRun } = continuation
    const checkpoint = await tx.runCheckpoint.findUnique({
      where: { id: continuation.checkpointId },
      select: { id: true, consumedByRunId: true, reason: true, sources: true },
    })
    if (!checkpoint || checkpoint.consumedByRunId !== null) return null

    const prior = await tx.run.findUniqueOrThrow({ where: { id: stoppedRun.id },
      select: { ...runContinuationContextSelect, goalOwnerId: true, goalOwnerKind: true,
        delegationInvocationId: true, delegationDepth: true, replyRootMessageId: true, cancelRequestedAt: true } })
    if (prior.cancelRequestedAt) return null
    if (prior.delegationRootRunId && !prior.delegationInvocationId
      && await returnAssignmentId(tx, stoppedRun.id)) {
      coordinator = true
      if (await returnAlreadySettled(tx, { rootRunId: prior.delegationRootRunId,
        agentId: stoppedRun.agentId, threadId: stoppedRun.threadId })) return null
    }
    if (prior.ticketWorkId) {
      const agent = await tx.agent.findUnique({ where: { id: stoppedRun.agentId }, select: { visibility: true } })
      if (agent?.visibility === 'private') {
        const work = await tx.agentTicketWork.findUnique({
          where: { id: prior.ticketWorkId }, select: { taskId: true },
        })
        if (!work || !await resolvePrivateTicketWorkAuthority(tx, {
          organizationId: stoppedRun.organizationId, agentId: stoppedRun.agentId, runId: stoppedRun.id,
          threadId: stoppedRun.threadId, ticketWorkId: prior.ticketWorkId, taskId: work.taskId, mode: 'resume',
        }, { ownerGrant: privateTicketOwnerGrantForActor(originalActor) })) return null
      }
    }
    if (prior.goalOwnerId && prior.goalOwnerKind) return null // The existing Goal dispatcher owns this checkpoint.

    if (await isThreadRunSlotBusy(tx, {
      agentId: stoppedRun.agentId,
      ...(stoppedRun.principalUserId ? { principalUserId: stoppedRun.principalUserId } : {}),
      threadId: stoppedRun.threadId,
    })) {
      if (coordinator && continuation.attempt >= AUTO_CONTINUATION_ATTEMPTS) return { evidenceLost: false }
      return deferAutoContinuation(tx, continuation)
    }

    const run = await tx.run.create({
      data: {
        agentId: stoppedRun.agentId,
        ...inheritRunContextFields(prior, stoppedRun.id),
        continuationOfRunId: stoppedRun.id,
        // Invocation children transfer their claim in admitDelegationRun.
        // A returning coordinator must already be bound when it is enqueued.
        ...(prior.delegationRootRunId && !prior.delegationInvocationId ? {
          delegationRootRunId: prior.delegationRootRunId, delegationDepth: prior.delegationDepth,
          replyRootMessageId: prior.replyRootMessageId,
        } : {}),
        principalUserId: stoppedRun.principalUserId,
        // A continuation has the same conversation delivery contract as the
        // run that checkpointed it. Dropping `channel` here makes the resolver
        // fall back to a hidden peer brief's root and hides later parts.
        replyPlacement: stoppedRun.replyPlacement,
        promptOverride: source.promptOverride ?? null,
        status: 'pending',
        threadId: stoppedRun.threadId,
        triggerMessageId: source.messageId,
      },
      select: { id: true },
    })

    const task = await tx.task.create({
      data: {
        agentId: stoppedRun.agentId,
        organizationId: stoppedRun.organizationId,
        purpose: `Continuation of run ${stoppedRun.id}`.slice(0, 200),
        runId: run.id,
        status: 'inbox',
      },
      select: { id: true },
    })

    const actorContext = withActionContext(source.actorContext, {
      agentId: parseAgentId(stoppedRun.agentId),
      channelId: parseChannelId(stoppedRun.channelId),
      taskId: parseTaskId(task.id),
      threadId: parseThreadId(stoppedRun.threadId),
    })
    const verify = checkpointEvidenceFor(originalActor)
    if (!await claimCheckpointForRun(tx, checkpoint, run.id, receipts => verify(tx, receipts, actorContext))) {
      // Someone else already claimed the checkpoint; there is nothing for this
      // continuation to resume from, so roll the whole unit back.
      throw new Error('CHECKPOINT_ALREADY_CONSUMED')
    }

    // Built explicitly rather than spread: the parent plan / workflow linkage
    // must NOT carry over. The stopping run already reported its outcome to the
    // parent step (completion and failure both do), so re-linking would advance
    // the workflow a second time.
    await enqueueRunExecution(
      tx,
      {
        actorContext,
        agentId: source.agentId,
        ...(stoppedRun.principalUserId ? { principalUserId: stoppedRun.principalUserId } : {}),
        interactive: false,
        messageId: source.messageId,
        ...(source.promptOverride ? { promptOverride: source.promptOverride } : {}),
        runId: parseRunId(run.id),
        taskId: parseTaskId(task.id),
        threadId: source.threadId,
      },
      `run:continue:${run.id}`,
    )

    await tx.taskEvent.create({
      data: {
        eventType: 'run.continued',
        payload: {
          auto: true,
          continuationOfRunId: stoppedRun.id,
          fromCheckpointId: continuation.checkpointId,
          runId: run.id,
        },
        taskId: task.id,
      },
    })

    return run.id
  }).catch((error: unknown) => {
    if (error instanceof CheckpointEvidenceUnavailable && prepared.status === 'allowed') {
      if (coordinator) return { evidenceLost: true }
      return deferAutoContinuation(prisma, continuation)
    }
    throw error
  })
  if (typeof result !== 'object' || result === null) return result
  // Resolve the original viewer outside the thread and checkpoint locks.
  const run = await prisma.run.findUniqueOrThrow({ where: { id: continuation.stoppedRun.id } })
  if (await recoverReturnNotice(prisma, run, { humanAuthority: humanAuthorityAdmission, realtimeTransport },
    { id: continuation.checkpointId, evidenceLost: result.evidenceLost })) return null
  return deferAutoContinuation(prisma, continuation)
}
