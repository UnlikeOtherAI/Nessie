import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import {
  applyReplyBookkeeping,
  QueueRetryAfterError,
  resolveSoleReaderScopes,
  soleReaderCandidateOf,
  soleReaderOfChannel,
  type PgRealtimeTransport,
} from '@nessie/runtime'
import {
  type RunExecuteJobPayload,
  type RunStatus,
  type TaskStatus,
} from '@nessie/schemas'
import { parseAgentRunLimits } from '../run-budget.js'
import type { ReplyPlacement, RunContext } from './types.js'
import { cleanupRunResumeState, cleanupTerminalRun } from './terminal-cleanup.js'
import { admitRunAgentCore } from './agent-core-admission.js'
import { resolveRunFinancialBoundary } from './financial-boundary.js'
import { selectedTeamIdOf } from '@nessie/db'
import { loadCommsConversationIdForThread } from './comms-conversation-context.js'
/**
 * This executor no longer owns the run: another one claimed it (our heartbeat
 * went stale, or we were slow), and its outcome belongs to that executor. The
 * job handler stops silently and acks — the work is being done elsewhere, so
 * neither a retry nor a terminal status write from here is wanted.
 */
export class RunFencedError extends Error {
  readonly runId: string

  constructor(runId: string) {
    super(`run ${runId} is executing on another worker; this executor was fenced out`)
    this.name = 'RunFencedError'
    this.runId = runId
  }
}

/**
 * How long an executor may go silent before another may take its run. Applied
 * with the database's clock, never the worker's: with N workers the comparison
 * is between machines whose clocks drift.
 */
const EXECUTOR_TAKEOVER_INTERVAL = '2 minutes'
export const EXECUTOR_TAKEOVER_MS = 2 * 60 * 1000
const EXECUTOR_HEARTBEAT_MS = 30_000

type ExecutorFence = { fenced: boolean; runId: string; token: string | null }

// The claim this execution holds, carried by the run's own async context.
//
// Deliberately ambient rather than another parameter on `updateRunStatus`, for
// the reason spelled out in `browser-cloud/release-hook.ts`: the point of fusing
// an obligation to the one status chokepoint is that no caller participates.
// Eight terminal paths reach `updateRunStatus`; every one must carry the token,
// and a ninth added later must carry it without its author having to know.
//
// And deliberately execution-scoped rather than a module-level registry: the
// store is created per `executeRunJob` and dies with it, so there is nothing to
// leak, nothing to clean up on an exit path, and no per-process table that a
// second replica would need to see. The authority is `runs.executor_token` in
// Postgres; this only remembers which token THIS execution minted.
const executorFence = new AsyncLocalStorage<ExecutorFence>()

/** Run `fn` as the execution that may come to hold `runId`. */
export const withRunExecutorFence = <T>(
  runId: string,
  fn: () => Promise<T>,
): Promise<T> => executorFence.run({ fenced: false, runId, token: null }, fn)

// The fence only when it is this execution's own run and a claim has stamped a
// token on it. Everything else — a status written before the claim, a test
// driving a status directly — is unfenced, exactly as it was.
const heldFence = (runId: string): ExecutorFence | null => {
  const fence = executorFence.getStore()
  return fence && fence.runId === runId && fence.token !== null ? fence : null
}

/** Record that this execution holds `runId` under `token`. */
export const registerExecutorFence = (runId: string, token: string): void => {
  const fence = executorFence.getStore()
  if (fence && fence.runId === runId) fence.token = token
}

/** Give the claim up: from here the run is unfenced and someone else may hold it. */
export const releaseExecutorFence = (runId: string): void => {
  const fence = executorFence.getStore()
  if (fence && fence.runId === runId) fence.token = null
}

/**
 * The token this execution claimed `runId` with, or null when it holds no
 * claim. The crash checkpointer needs it by value: its write is a conditional
 * statement of its own rather than a status write, so it cannot ride the
 * ambient fence the way `updateRunStatus` does.
 */
export const currentExecutorToken = (runId: string): string | null =>
  heldFence(runId)?.token ?? null

/**
 * Hand a run back mid-flight when this execution intentionally asks the queue
 * to retry it.
 *
 * Clearing the heartbeat alongside the token is the point: `claimRunForExecution`
 * admits a `running` run only once its executor has gone silent for the takeover
 * window, so releasing the token alone would leave the run parked for two
 * minutes while a nacked job sat pending. With a null heartbeat the next worker
 * claims it on its very next poll and resumes from the crash checkpoint — which
 * is what makes "drain within sixty seconds" true for a 45-minute run.
 *
 * Conditional on still holding the run, so a fenced-out executor cannot release
 * the winner's claim on its way out.
 */
export const handBackRunExecution = async (
  prisma: PrismaClient,
  runId: string,
): Promise<boolean> => {
  const token = currentExecutorToken(runId)
  if (!token) return false
  const released = await prisma.$executeRaw`
    UPDATE runs
    SET executor_token = NULL, executor_heartbeat_at = NULL
    WHERE id = ${runId}::uuid AND executor_token = ${token}::uuid
  `
  releaseExecutorFence(runId)
  return released === 1
}

/**
 * Hand back a retrying run, deferring the queue claim past the lease takeover
 * window when the hand-back statement itself cannot reach Postgres. The queue
 * claim version still advances, but the delayed nack adds the matching retry
 * capacity while it waits for the live-looking claim to become safely stale.
 */
export const handBackRunExecutionForRetry = async (
  prisma: PrismaClient,
  runId: string,
): Promise<boolean> => {
  try {
    return await handBackRunExecution(prisma, runId)
  } catch (error) {
    throw new QueueRetryAfterError(
      `run ${runId} claim hand-back failed; retry after takeover window`,
      EXECUTOR_TAKEOVER_MS + 1_000,
      { cause: error },
    )
  }
}

/**
 * Stop the run here if a heartbeat has already discovered the takeover, so a
 * fenced-out executor abandons the loop at the next iteration boundary instead
 * of running to completion and only then finding it cannot write the outcome.
 */
export const assertExecutorHoldsRun = (runId: string): void => {
  if (heldFence(runId)?.fenced === true) throw new RunFencedError(runId)
}

/**
 * Refresh `executor_heartbeat_at` while the run executes, so no other executor
 * mistakes a live run for a crashed one.
 *
 * Only a zero-row UPDATE fences: that means the row no longer carries our
 * token, which is another executor holding it. A transport or database error is
 * logged and retried on the next tick — a blip must never abort a healthy run.
 * The timer is unref'd so it can never hold the process open, and the handle's
 * `stop` is called on every exit path.
 */
export const startExecutorHeartbeat = (
  prisma: PrismaClient,
  runId: string,
): { stop: () => void } => {
  const fence = heldFence(runId)
  if (!fence) return { stop: () => undefined }
  const timer = setInterval(() => {
    if (fence.fenced || fence.token === null) return
    void prisma
      .$executeRaw`
        UPDATE runs
        SET executor_heartbeat_at = now()
        WHERE id = ${runId}::uuid AND executor_token = ${fence.token}::uuid
      `
      .then((count) => {
        if (count > 0) return
        fence.fenced = true
        console.warn(
          `[worker] run ${runId} was taken over by another executor; abandoning it here`,
        )
      })
      .catch((error: unknown) => {
        console.warn('[worker] could not refresh executor heartbeat for run', runId, error)
      })
  }, EXECUTOR_HEARTBEAT_MS)
  timer.unref()
  return { stop: () => clearInterval(timer) }
}

export const updateTaskStatus = async (
  prisma: PrismaClient,
  taskId: string,
  status: TaskStatus,
): Promise<void> => {
  await prisma.task.update({
    where: { id: taskId },
    data: { status },
  })
}

export const updateRunStatus = async (
  prisma: PrismaClient,
  runId: string,
  status: RunStatus,
  // Runtime callers must carry their transport so every visible copy of the
  // working marker clears. A transport-free caller must explicitly say so.
  transport: PgRealtimeTransport | null,
): Promise<void> => {
  const terminal =
    status === 'completed' || status === 'failed' || status === 'cancelled'
  // A suspended run is parked for a person, and no executor ever claims this
  // row again: `claimRunForExecution` admits only `pending` or a `running` run
  // whose executor has gone silent, and the approval or card press starts a NEW
  // run (see the crash-state note further down this function). So releasing
  // here is not about a later claim. What it does is leave no window in which
  // the row still names a worker that has stopped executing it: the fence is
  // dropped with it, so the heartbeat stops refreshing a claim on a parked run,
  // and `clearCrashCheckpoint`'s two-sided fence is written for exactly this
  // statement having already cleared `runs.executor_token`.
  const suspended = status === 'waiting_approval' || status === 'waiting_input'
  const data = {
    finishedAt: terminal ? new Date() : null,
    startedAt: status === 'running' ? new Date() : undefined,
    status,
    ...(suspended ? { executorToken: null } : {}),
  }
  const fence = heldFence(runId)
  // Read before the write below, because the suspended branch releases the
  // fence as part of parking the run — and the crash-state clear still has to
  // prove which executor is doing the clearing.
  const fenceToken = fence?.token ?? null
  if (fence === null) {
    // No claim holds the run here: a status written before the claim (the quiet
    // PA-presence cancellation), or a caller outside a run execution.
    // Unchanged behaviour, including throwing on a missing run.
    await prisma.run.update({ where: { id: runId }, data })
  } else {
    if (fence.fenced) throw new RunFencedError(runId)
    const { count } = await prisma.run.updateMany({
      where: { id: runId, executorToken: fence.token },
      data,
    })
    if (count === 0) {
      // Zero rows means the row stopped carrying our token: another executor
      // took the run over. Its outcome is that executor's to write, so this one
      // records nothing — not this status, and not the release hook below.
      fence.fenced = true
      throw new RunFencedError(runId)
    }
    // The row no longer carries the token we would fence on, so stop pretending
    // it does; the heartbeat reads the same registry and falls silent with it.
    if (suspended) releaseExecutorFence(runId)
  }

  // Crash state is shed here for the same reason the working marker below is:
  // fused to the one status chokepoint rather than to any single path, so a
  // ninth terminal path added later cannot leave a resumable checkpoint behind
  // a finished run. A terminal run has nothing left to resume; a suspended one
  // is resumed by a NEW run from its note, never in place by this one.
  //
  // Fenced on the token this execution claimed with, so a superseded executor
  // reaching a terminal status of its own cannot erase the state the live
  // executor is still writing. The unfenced variant is only for a status
  // written from outside any execution, which is the run's ending, not a
  // competitor for it.
  if (suspended) {
    await cleanupRunResumeState(prisma, runId, {
      executorToken: fenceToken,
      mode: 'best-effort',
    })
  }

  // Clearing the "looking at this" reaction is fused to the terminal
  // transition rather than to any one terminal path, so completion, failure,
  // budget stop and cancellation all drop it without having to remember. A
  // crashed run is re-delivered by the queue and ends up here too, which is
  // what keeps the marker from outliving the work.
  if (!terminal) return
  await cleanupTerminalRun(prisma, runId, transport ?? null, {
    executorToken: fenceToken,
    mode: 'best-effort',
  })
}

export type RunClaim =
  | {
    claimed: true
    /**
     * The status the run carried before this claim. `running` means this
     * execution is taking over from an executor that went silent, so the
     * caller looks for a crash checkpoint to resume from rather than starting
     * the run again from its prompt.
     */
    priorStatus: RunStatus
    token: string
  }
  | { claimed: false; priorStatus: null; token: null }

// Atomic start claim: flips a still-claimable run to `running` and stamps this
// executor's fencing token in a single statement. A terminal run
// (completed/failed/cancelled) matches nothing, so a re-driven job for a
// finished run is not resurrected.
//
// `running` stays in the WHERE, but no longer unconditionally. It used to be
// admitted outright because the queue's lock renewal made a re-claim mean
// "the previous worker crashed" — true with one worker, false with N, where the
// previous executor may simply have missed a renewal or be slow. So a `running`
// run is admitted only when its executor has gone silent for longer than the
// takeover window, measured on the database's clock. `count === 0` means a live
// executor holds it: the caller acks its job rather than nacking, because the
// work is being done, just not here.
export const claimRunForExecution = async (
  prisma: PrismaClient,
  runId: string,
): Promise<RunClaim> => {
  const token = randomUUID()
  // The CTE reads the pre-update snapshot, so `prior.status` is what the run
  // carried when the statement started — which is how the caller learns it is
  // taking a run over rather than starting one, and therefore whether to look
  // for a crash checkpoint.
  const rows = await prisma.$queryRaw<{ prior_status: RunStatus }[]>`
    WITH prior AS (SELECT id, status, executor_heartbeat_at FROM runs WHERE id = ${runId}::uuid)
    UPDATE runs
    SET status = 'running',
        started_at = now(),
        executor_token = ${token}::uuid,
        executor_heartbeat_at = now()
    FROM prior
    WHERE runs.id = prior.id
      AND (
        prior.status = 'pending'
        OR (
          prior.status = 'running'
          AND (
            prior.executor_heartbeat_at IS NULL
            OR prior.executor_heartbeat_at < now() - ${EXECUTOR_TAKEOVER_INTERVAL}::interval
          )
        )
      )
    RETURNING prior.status AS prior_status
  `
  const priorStatus = rows[0]?.prior_status
  if (rows.length !== 1 || !priorStatus) return { claimed: false, priorStatus: null, token: null }
  registerExecutorFence(runId, token)
  return { claimed: true, priorStatus, token }
}

export const setAgentStatus = async (
  prisma: PrismaClient,
  agentId: string,
  status: | 'idle'
    | 'thinking'
    | 'executing'
    | 'waiting_approval'
    | 'waiting_input'
    | 'error',
): Promise<void> => {
  await prisma.agent.update({
    where: { id: agentId },
    data: { status },
  })
}

// Reply-thread placement (#233): after a run-authored message is created with
// `rootMessageId`, update the root's materialized reply metadata in the same
// unit of work and return it for realtime fan-out. A bookkeeping failure
// propagates exactly like a message-create failure — no silent fallback.
export const applyRunReplyBookkeeping = async (
  prisma: Pick<PrismaClient, '$queryRaw'>,
  context: RunContext,
  replyCreatedAt: Date,
): Promise<ReplyPlacement | undefined> => {
  const rootMessageId = context.replyRootMessageId
  if (!rootMessageId) return undefined
  const meta = await applyReplyBookkeeping(prisma, {
    rootMessageId,
    replyCreatedAt,
    authorId: context.agent.id,
  })
  return { rootMessageId, meta }
}

export const loadRunContext = async (
  prisma: PrismaClient,
  payload: RunExecuteJobPayload,
): Promise<RunContext | null> => {
  const run = await prisma.run.findUnique({
    where: { id: payload.runId },
    include: {
      agent: {
        select: {
          agentKind: true,
          // A soft-deleted agent must not start work. Selected here so run
          // admission can refuse one without a second query — see the guard in
          // `run-job.ts`, which cancels the run quietly rather than failing it.
          deletedAt: true,
          effort: true,
          executionMode: true,
          financialBoundary: true,
          id: true,
          model: true,
          localInferenceBindingId: true,
          modelSubscriptionId: true,
          name: true,
          parentAgentId: true,
          ownerUserId: true,
          provider: true,
          // Optional explicit per-run caps; absent keys fall through to the
          // deployment backstop (see run-budget.ts).
          runLimits: true,
          speakingStyle: true,
          systemManaged: true,
          systemPrompt: true,
          systemSlug: true,
          // An agent's own instructions live in its own team's documents.
          teamId: true,
          visibility: true,
        },
      },
      thread: {
        select: {
          id: true,
          channel: {
            select: {
              id: true,
              organizationId: true,
              dashboardId: true,
              projectId: true,
              teamId: true,
              visibility: true,
              systemChannelType: true,
              dmKey: true,
              // The team the run acts in (`resolveRunTeamId`): its project's.
              project: {
                select: {
                  teamId: true,
                  teams: {
                    where: { systemManaged: false }, select: { id: true }, orderBy: { createdAt: 'asc' }, take: 1,
                  },
                },
              },
            },
          },
        },
      },
      tasks: {
        where: { id: payload.taskId },
        select: { id: true },
        take: 1,
      },
      trigger: { select: { agentId: true, targetThreadId: true } },
    },
  })

  const task = run?.tasks[0]
  if (!run || !task) {
    return null
  }

  const organizationId = run.thread.channel.organizationId
  // The team the run acts in (`resolveRunTeamId`): its room's project's team —
  // a home or direct message is in its team's channel root.
  const channelProject = run.thread.channel.project
  const owningTeamId = channelProject.teamId ?? channelProject.teams[0]?.id ?? null
  const runTeamId = owningTeamId ?? selectedTeamIdOf(payload.actorContext?.tenant)
  const { consumedSources, coreDocuments } = await admitRunAgentCore({
    organizationId,
    payload,
    prisma,
    run,
  })

  // One indexed lookup, cached on the context. The live stream gate calls the
  // disclosure predicate for every delta and must never perform IO itself.
  const [boundAgents, emailConversation, members, commsConversationId] = await Promise.all([
    prisma.agentBinding.findMany({
      where: { channelId: run.thread.channel.id },
      select: { agentId: true },
    }),
    // Cached with the context for the same reason as the bindings: the live
    // disclosure gate consults it per delta and must not perform IO. Non-null
    // only when this thread IS an email conversation's operations thread, which
    // is what makes reading that one conversation unprivileged here.
    prisma.emailConversation.findUnique({
      where: { threadId: run.thread.id },
      select: { id: true, mailboxId: true },
    }),
    // The same for the sole reader, which only a room its key names can have.
    soleReaderCandidateOf(run.thread.channel)
      ? prisma.channelMember.findMany({
        where: { channelId: run.thread.channel.id },
        select: { userId: true },
        take: 2,
      })
      : Promise.resolve([]),
    loadCommsConversationIdForThread(prisma, run.thread.id),
  ])
  // The run's drafts-only boundary, resolved once for the whole run (`financial-boundary.ts`).
  const { financialBoundary: agentBoundary, ...agent } = run.agent
  const financialBoundary = await resolveRunFinancialBoundary(prisma, {
    agentBoundary, agentId: agent.id, messageIds: [payload.messageId, ...(payload.batchMessageIds ?? [])],
    runBoundary: run.financialBoundary, runId: run.id,
  })
  const soleReaderUserId = soleReaderOfChannel({ ...run.thread.channel, members })
  // Resolved once, before anything streams: the gate is monotone only while
  // what the destination implies stays fixed for the whole run.
  const soleReaderScopes = await resolveSoleReaderScopes(prisma, organizationId, soleReaderUserId, runTeamId)

  return {
    agent: {
      ...agent,
      ...(run.outcomeModelProvider && run.outcomeModel
        ? { provider: run.outcomeModelProvider, model: run.outcomeModel,
          localInferenceBindingId: null, modelSubscriptionId: null } : {}),
      runLimits: parseAgentRunLimits(agent.runLimits),
    },
    coreDocuments,
    boundAgentIds: boundAgents.map((binding) => binding.agentId),
    emailConversationId: emailConversation?.id ?? null,
    emailMailboxId: emailConversation?.mailboxId ?? null,
    commsConversationId,
    soleReaderScopes,
    soleReaderUserId,
    channel: {
      ...run.thread.channel,
      // A home or direct message is in its team's channel root.
      owningTeamId,
    },
    consumedSources,
    run: {
      id: run.id,
      outcomeJobId: run.outcomeJobId,
      outcomeProfileRevisionId: run.outcomeProfileRevisionId,
      outcomeModelProvider: run.outcomeModelProvider,
      outcomeModel: run.outcomeModel,
      delegationRootRunId: run.delegationRootRunId,
      delegationInvocationId: run.delegationInvocationId,
      delegationDepth: run.delegationDepth,
      financialBoundary,
      delegationAwaitingResults: run.delegationRootRunId
        ? await prisma.agentDelegation.count({ where: { parentRunId: run.id, deliveredAt: null } }) > 0
        : false,
      triggerId: run.triggerId,
      triggerDeliveryId: run.triggerDeliveryId,
      principalUserId: run.principalUserId,
      threadId: run.thread.id,
      createdAt: run.createdAt,
      replyPlacement: run.replyPlacement,
      trigger: run.trigger,
      modelSubscriptionId: run.modelSubscriptionId,
      continuationOfRunId: run.continuationOfRunId,
      restartOfRunId: run.restartOfRunId,
      modelFundingVersion: run.modelFundingVersion,
      modelSubscriptionModel: run.modelSubscriptionModel,
      modelSubscriptionEpoch: run.modelSubscriptionEpoch,
      modelContextWindowTokens: run.modelContextWindowTokens,
    },
    task,
  }
}
