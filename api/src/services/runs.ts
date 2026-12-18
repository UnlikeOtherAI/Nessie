import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import {
  parseAgentId,
  parseChannelId,
  parseRunId,
  parseTaskId,
  parseThreadId,
  parseUserId,
  ticketWorkThreadRefOf,
  withActionContext,
  withDelegatedSystemDmIdentity,
  type AuthorizedActionContext,
  type RunStatus,
} from '@nessie/schemas'

import {
  agentWorkingInTeamWhere, channelInTeamWhere, enqueueRunExecution, IndependentRunAdmissionError, isThreadRunSlotBusy,
  selectedTeamIdOf, wakeDelayedRunJob,
} from '@nessie/db'
import {
  buildAgentVisibilityWhere, cancelAgentDelegations, ChannelDecisionPolicyError, recordManualStartDelivery,
} from '@nessie/team-admin'
import { resolveRunReplayContext } from './run-policy-replay.js'
import type { ClosedAgentCard } from './agent-card-closed-announce.js'
import { cancelAgentCardsForRun } from './agent-card-sweep.js'
import { expirePendingToolApprovalsForRun } from './approval-resume.js'
import {
  ACTIVE_RUN_STATUSES,
  RESTARTABLE_RUN_STATUSES,
  handoffProductSlug,
  loadRunForActor,
  runRoomTeamId,
} from './run-access.js'

export type ActiveRunSummary = {
  id: string
  agentId: string
  agentName: string
  threadId: string
  channelId: string
  status: RunStatus
  startedAt: string | null
  createdAt: string
  cancelRequested: boolean
  toolCallCount: number
}

export const listActiveRuns = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
  /** The selected team: another team's runs are not listed. */
  teamId: string,
): Promise<ActiveRunSummary[]> => {
  const runs = await prisma.run.findMany({
    where: {
      agent: { AND: [agentWorkingInTeamWhere(teamId, userId), buildAgentVisibilityWhere({ organizationId, userId })] },
      status: { in: ACTIVE_RUN_STATUSES },
      thread: { channel: { organizationId, ...channelInTeamWhere(teamId, userId) } },
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: {
      id: true,
      agentId: true,
      status: true,
      startedAt: true,
      createdAt: true,
      cancelRequestedAt: true,
      threadId: true,
      thread: { select: { channelId: true } },
      agent: { select: { name: true } },
      // A step of another call (a coding wait's later reads) is that call, counted once.
      _count: { select: { toolCalls: { where: { parentToolCallId: null } } } },
    },
  })

  return runs.map((run) => ({
    id: run.id,
    agentId: run.agentId,
    agentName: run.agent.name,
    threadId: run.threadId,
    channelId: run.thread.channelId,
    status: run.status,
    startedAt: run.startedAt?.toISOString() ?? null,
    createdAt: run.createdAt.toISOString(),
    cancelRequested: run.cancelRequestedAt != null,
    toolCallCount: run._count.toolCalls,
  }))
}

export type RestartableRunSummary = {
  id: string
  agentId: string
  agentName: string
  threadId: string
  channelId: string
  status: RunStatus
  finishedAt: string | null
  createdAt: string
  toolCallCount: number
  // The run's own unconsumed `RunCheckpoint`, when it stopped with durable work
  // state. Present = the admin panel offers Continue
  // as the primary affordance; null = restart only.
  checkpointId: string | null
}

// Recently-ended runs that can be restarted (failed or cancelled), so the UI can
// offer the "restart" control next to the live-run list. Handoff-bound runs are
// excluded — they are never restartable through this path.
export const listRestartableRuns = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
  /** The selected team: another team's runs are not listed. */
  teamId: string,
): Promise<RestartableRunSummary[]> => {
  const runs = await prisma.run.findMany({
    where: {
      agent: { AND: [agentWorkingInTeamWhere(teamId, userId), buildAgentVisibilityWhere({ organizationId, userId })] },
      status: { in: RESTARTABLE_RUN_STATUSES },
      thread: { ticketWork: { none: {} }, channel: { organizationId, ...channelInTeamWhere(teamId, userId) } },
      ticketWorkId: null,
      triggerMessageId: { not: null },
    },
    orderBy: { finishedAt: 'desc' },
    take: 20,
    select: {
      id: true,
      agentId: true,
      status: true,
      finishedAt: true,
      createdAt: true,
      threadId: true,
      thread: { select: { channelId: true, metadata: true } },
      agent: { select: { name: true } },
      triggerMessage: { select: { metadata: true } },
      checkpoint: { select: { id: true, consumedByRunId: true } },
      // A step of another call (a coding wait's later reads) is that call, counted once.
      _count: { select: { toolCalls: { where: { parentToolCallId: null } } } },
    },
  })

  return runs
    .filter((run) => !ticketWorkThreadRefOf(run.thread.metadata)
      && handoffProductSlug(run.triggerMessage?.metadata ?? null) === null)
    .map((run) => ({
      id: run.id,
      agentId: run.agentId,
      agentName: run.agent.name,
      threadId: run.threadId,
      channelId: run.thread.channelId,
      status: run.status,
      finishedAt: run.finishedAt?.toISOString() ?? null,
      createdAt: run.createdAt.toISOString(),
      toolCallCount: run._count.toolCalls,
      checkpointId:
        run.checkpoint && run.checkpoint.consumedByRunId === null
          ? run.checkpoint.id
          : null,
    }))
}

export type CancelRunResult =
  | { kind: 'not_found' }
  | { kind: 'handoff_managed'; productSlug: string }
  | { kind: 'already_terminal'; status: RunStatus }
  // A queued or approval-suspended run: flipped straight to `cancelled`; it never
  // executes. `channelId`/`agentId` let the route publish realtime, and
  // `closedCards` are the cards the run was waiting on, cancelled with it.
  | { kind: 'cancelled'; agentId: string; channelId: string; closedCards: ClosedAgentCard[] }
  // A running run: the cooperative flag is set; the worker terminalizes it.
  | { kind: 'cancel_requested'; agentId: string; channelId: string }

export const requestRunCancellation = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    runId: string
    cancelledByUserId: string
    sourceActor?: AuthorizedActionContext
    /**
     * The canceller's selected team. Omitted only by the system sweeps that
     * cancel a run their own grant or card owns, which ask in the run's room's
     * own team.
     */
    teamId?: string
  },
): Promise<CancelRunResult> => {
  const run = await loadRunForActor(prisma, input.runId, {
    organizationId: input.organizationId,
    teamId: input.teamId ?? await runRoomTeamId(prisma, input.runId),
    userId: input.cancelledByUserId,
    sourceActor: input.sourceActor,
  })
  if (!run) return { kind: 'not_found' }

  const productSlug = handoffProductSlug(run.triggerMessageMetadata)
  if (productSlug) return { kind: 'handoff_managed', productSlug }

  if (run.delegationRootRunId) {
    const stopped = await prisma.$transaction((tx) => cancelAgentDelegations(tx, {
      organizationId: input.organizationId, runId: input.runId, cancelledByUserId: input.cancelledByUserId,
    }))
    if (stopped.runIds.length > 0) {
      // A run of the job that is waiting (a busy model service) stops now, not when its wait ends.
      for (const runId of stopped.runIds) await wakeDelayedRunJob(prisma, runId)
      return { kind: 'cancel_requested', agentId: run.agentId, channelId: run.channelId }
    }
  }

  const now = new Date()

  // The worker may start or park after authorization. Compare the status on the
  // write and retry that decision if the worker won the transition.
  let status = run.status
  while (ACTIVE_RUN_STATUSES.includes(status)) {
    const running = status === 'running'
    const claimed = await prisma.run.updateMany({
      where: { id: run.id, status },
      data: { cancelRequestedAt: now, cancelRequestedByUserId: input.cancelledByUserId,
        ...(!running && { status: 'cancelled', finishedAt: now }) },
    })
    if (claimed.count === 0) {
      const fresh = await prisma.run.findUnique({ where: { id: run.id }, select: { status: true } })
      if (!fresh) return { kind: 'not_found' }
      status = fresh.status
      continue
    }
    if (running) {
      // A running run waiting for a busy model service sits as a delayed job; its claim ends it now.
      await wakeDelayedRunJob(prisma, run.id)
      return { kind: 'cancel_requested', agentId: run.agentId, channelId: run.channelId }
    }

    await expirePendingToolApprovalsForRun(prisma, run.id)
    const closedCards = await cancelAgentCardsForRun(prisma, run.id)
    await prisma.task.updateMany({ where: { runId: run.id }, data: { status: 'cancelled' } })
    const task = await prisma.task.findFirst({ where: { runId: run.id }, select: { id: true } })
    if (task) {
      await prisma.taskEvent.create({
        data: {
          eventType: 'run.cancelled',
          payload: {
            cancelRequestedAt: now.toISOString(),
            cancelledByUserId: input.cancelledByUserId,
            hadPartialText: false,
            stage: 'queued',
          },
          taskId: task.id,
        },
      })
    }
    return { kind: 'cancelled', agentId: run.agentId, channelId: run.channelId, closedCards }
  }

  return { kind: 'already_terminal', status }
}

export type PauseRunResult =
  | { kind: 'not_found' }
  | { kind: 'handoff_managed'; productSlug: string }
  // Queued, parked on an approval or a card, finished, or part of a delegated
  // job: nothing is working that could stop and keep its place.
  | { kind: 'not_pausable'; status: RunStatus }
  // The cooperative flag is set (or already was); the worker checkpoints the
  // run at its next boundary.
  | { kind: 'pause_requested'; agentId: string; channelId: string }

/**
 * Ask a working run to stop at its next boundary and keep its place, which
 * Continue or a reply resumes. The same entitlement as cancel, the same
 * hand-off guard. A delegated job's runs are stopped together or not at all,
 * so they cannot be paused. A second request while one is pending answers the
 * same and keeps the first request's who and when.
 */
export const requestRunPause = async (
  prisma: PrismaClient,
  input: { sourceActor?: AuthorizedActionContext; organizationId: string;
    pausedByUserId: string; runId: string; teamId: string },
): Promise<PauseRunResult> => {
  const run = await loadRunForActor(prisma, input.runId, {
    organizationId: input.organizationId,
    teamId: input.teamId,
    userId: input.pausedByUserId,
    sourceActor: input.sourceActor,
  })
  if (!run) return { kind: 'not_found' }

  const productSlug = handoffProductSlug(run.triggerMessageMetadata)
  if (productSlug) return { kind: 'handoff_managed', productSlug }
  if (run.delegationRootRunId) return { kind: 'not_pausable', status: run.status }

  await prisma.run.updateMany({
    where: { id: run.id, pauseRequestedAt: null, status: 'running' },
    data: { pauseRequestedAt: new Date(), pauseRequestedByUserId: input.pausedByUserId },
  })
  // A run waiting for a busy model service resumes now, and pauses at its first boundary.
  await wakeDelayedRunJob(prisma, run.id)
  const fresh = await prisma.run.findUnique({
    where: { id: run.id },
    select: { pauseRequestedAt: true, status: true },
  })
  return fresh?.status === 'running' && fresh.pauseRequestedAt !== null
    ? { kind: 'pause_requested', agentId: run.agentId, channelId: run.channelId }
    : { kind: 'not_pausable', status: fresh?.status ?? run.status }
}

export type RestartRunResult =
  | { kind: 'not_found' }
  | { kind: 'handoff_managed'; productSlug: string }
  | { kind: 'not_terminal'; status: RunStatus }
  | { kind: 'not_restartable'; status: RunStatus }
  | { kind: 'input_unavailable' }
  | { kind: 'policy_authority_unavailable' }
  // Another run is in flight on the same (agent, thread): a human explicitly
  // restarting into a busy thread gets a clear 409, not a silent queue.
  | { kind: 'thread_busy' }
  | { kind: 'restarted'; runId: string; taskId: string; agentId: string; channelId: string }

export const restartRun = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: { organizationId: string; runId: string },
): Promise<RestartRunResult> => {
  const run = await loadRunForActor(prisma, input.runId, {
    sourceActor: actorContext,
    organizationId: input.organizationId,
    teamId: selectedTeamIdOf(actorContext.tenant),
    userId: actorContext.actor.actorId,
  }, { ordinaryReplay: true })
  if (!run) return { kind: 'not_found' }
  if (run.goalOwnerId) return { kind: 'not_restartable', status: run.status }

  // A PA presence represents one person in a shared room. A colleague may be
  // able to read the room, but cannot restart work under that person's PA.
  if (
    run.principalUserId
    && actorContext.actor.actorId !== run.principalUserId
  ) return { kind: 'not_found' }

  const productSlug = handoffProductSlug(run.triggerMessageMetadata)
  if (productSlug) return { kind: 'handoff_managed', productSlug }

  if (ACTIVE_RUN_STATUSES.includes(run.status)) {
    return { kind: 'not_terminal', status: run.status }
  }
  if (!RESTARTABLE_RUN_STATUSES.includes(run.status)) {
    return { kind: 'not_restartable', status: run.status }
  }
  if (!run.triggerMessageId) {
    return { kind: 'input_unavailable' }
  }
  // The original input must still exist to replay it.
  const message = await prisma.message.findUnique({
    where: { id: run.triggerMessageId },
    select: { id: true, content: true },
  })
  if (!message) return { kind: 'input_unavailable' }

  let replay: Awaited<ReturnType<typeof resolveRunReplayContext>>
  try {
    replay = await resolveRunReplayContext(prisma, run, actorContext)
  } catch (error) {
    if (error instanceof ChannelDecisionPolicyError) return { kind: 'policy_authority_unavailable' }
    throw error
  }

  const created = await prisma.$transaction(async (tx) => {
    // Same (agent, thread) slot as every other run-creation path: restarting
    // into a busy thread is rejected, never silently queued.
    if (await isThreadRunSlotBusy(tx, {
      agentId: run.agentId,
      ...(run.principalUserId ? { principalUserId: run.principalUserId } : {}),
      threadId: run.threadId,
    })) {
      return { busy: true as const }
    }
    if (actorContext.actor.actorType !== 'user' || !await tx.user.count({ where: {
      id: actorContext.actor.actorId, uoaSub: actorContext.actionContext.uoaIdentity?.subject ?? null,
    } })) return { missingOrigin: true as const }
    const successorId = randomUUID()
    const receipt = await recordManualStartDelivery(tx, actorContext, { agentId: run.agentId }, {
      kind: 'run_restart', actionKey: successorId, subjectId: run.id,
    })
    const newRun = await tx.run.create({
      data: {
        id: successorId, triggerDeliveryId: receipt.triggerDeliveryId,
        agentId: run.agentId,
        principalUserId: run.principalUserId,
        status: 'pending',
        threadId: run.threadId,
        triggerMessageId: message.id,
        restartOfRunId: run.id,
        // A restart replays the same trigger message, so it inherits the
        // original run's placement judgement rather than silently re-defaulting.
        replyPlacement: run.replyPlacement,
        promptOverride: run.promptOverride ?? null,
      },
      select: { id: true },
    })
    const newTask = await tx.task.create({
      data: {
        agentId: run.agentId,
        organizationId: input.organizationId,
        purpose: message.content.slice(0, 200),
        runId: newRun.id,
        status: 'inbox',
      },
      select: { id: true },
    })
    const queued = await enqueueRunExecution(
      tx,
      {
        // Same precedence as the continue path: a PA shared-channel presence
        // keeps its own principal, and otherwise a single-member system DM
        // stamps the person restarting, who is that DM's one member.
        actorContext: withActionContext(
          withDelegatedSystemDmIdentity(replay.actorContext, {
            systemChannelType: run.channelSystemChannelType,
          }),
          {
            agentId: parseAgentId(run.agentId),
            channelId: parseChannelId(run.channelId),
            ...(run.principalUserId
              ? { effectiveUserId: parseUserId(run.principalUserId) }
              : {}),
            taskId: parseTaskId(newTask.id),
            threadId: parseThreadId(run.threadId),
          },
        ),
        agentId: parseAgentId(run.agentId),
        ...(run.principalUserId ? { principalUserId: run.principalUserId } : {}),
        interactive: replay.interactive,
        messageId: message.id,
        ...(run.promptOverride ? { promptOverride: run.promptOverride } : {}),
        // Who pressed Restart. The replay acts as them, and the
        // project-operator arm opens only when the replayed input is theirs.
        ...(actorContext.actor.actorType === 'user'
          ? { resumedByUserId: parseUserId(actorContext.actor.actorId) }
          : {}),
        runId: parseRunId(newRun.id),
        taskId: parseTaskId(newTask.id),
        threadId: parseThreadId(run.threadId),
      },
      // A fresh run id keys the job so it never collides with the original run's
      // enqueue key (`run:<messageId>:<agentId>`), which would be a no-op.
      `run:restart:${newRun.id}`,
    )
    if (!queued) {
      throw new Error('Restart enqueue conflict')
    }
    return { runId: newRun.id, taskId: newTask.id }
  }).catch((error: unknown) => {
    if (error instanceof IndependentRunAdmissionError) return { missingOrigin: true as const }
    throw error
  })

  if ('missingOrigin' in created) return { kind: 'input_unavailable' }
  if ('busy' in created) {
    return { kind: 'thread_busy' }
  }

  return {
    kind: 'restarted',
    runId: created.runId,
    taskId: created.taskId,
    agentId: run.agentId,
    channelId: run.channelId,
  }
}
