import { captureWorkerFault } from '../../instrument.js'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'

import type { Prisma, PrismaClient } from '@prisma/client'
import {
  claimRunExecution,
  EXECUTOR_TAKEOVER_MS,
  lockDiscardedRunWakes,
  skipDiscardedWakes,
  type RunExecutionClaimOptions,
} from '@nessie/db'
import {
  applyReplyBookkeeping,
  QueueRetryAfterError,
  type PgRealtimeTransport,
} from '@nessie/runtime'
import {
  type RunStatus,
  type TaskStatus,
} from '@nessie/schemas'
import type { ReplyPlacement, RunContext } from './types.js'
import { lockRunForExit, type CancellationOptions } from './cancellation-claim.js'
import { syncTicketWorking } from './ticket-working-marker.js'
import { cleanupRunResumeState, cleanupTerminalRun, dropUnreadThoughtSteers } from './terminal-cleanup.js'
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

// How long an executor may go silent before another may take its run is
// `EXECUTOR_TAKEOVER_MS` in `@nessie/db` (`run-recovery.ts`), applied with the
// database's clock by the claim statement there.
const EXECUTOR_HEARTBEAT_MS = 30_000

type RunPickup = { recoverFromToken?: string | null }

type ExecutorFence = {
  pickup?: RunPickup
  fenced: boolean
  runId: string
  token: string | null
  claim?: 'fresh' | 'takeover' | 'released'
}

// Postgres owns the claim. Remember its token only in the job that acquired
// it, so status writes and terminal effects share the same ownership check.
const executorFence = new AsyncLocalStorage<ExecutorFence>()

/** Run `fn` as the execution that may come to hold `runId`. */
export const withRunExecutorFence = <T>(
  runId: string,
  fn: () => Promise<T>,
): Promise<T> => executorFence.run({ fenced: false, runId, token: null }, fn)

// Remember the first observation even if admission fails before a context exists.
export const rememberRunPickup = (runId: string, pickup: RunPickup): void => {
  const fence = executorFence.getStore()
  if (fence?.runId === runId) fence.pickup ??= pickup
}

export const runPickup = (runId: string): RunPickup | undefined => {
  const fence = executorFence.getStore()
  return fence?.runId === runId ? fence.pickup : undefined
}

// A token from another job, even for this same run, grants no authority here.
const heldFence = (runId: string): ExecutorFence | null => {
  const fence = executorFence.getStore()
  return fence && fence.runId === runId && fence.token !== null ? fence : null
}

/** Record that this execution holds `runId` under `token`. */
export const registerExecutorFence = (runId: string, token: string, priorStatus?: RunStatus): void => {
  const fence = executorFence.getStore()
  if (fence && fence.runId === runId) {
    fence.token = token
    fence.claim = priorStatus === 'pending' ? 'fresh' : 'takeover'
  }
}

/** Give the claim up: from here the run is unfenced and someone else may hold it. */
export const releaseExecutorFence = (runId: string): void => {
  const fence = executorFence.getStore()
  if (fence && fence.runId === runId) {
    fence.token = null
    fence.claim = 'released'
  }
}

/**
 * The token this execution claimed `runId` with, or null when it holds no
 * claim. The crash checkpointer needs it by value: its write is a conditional
 * statement of its own rather than a status write, so it cannot ride the
 * ambient fence the way `updateRunStatus` does.
 */
export const currentExecutorToken = (runId: string): string | null =>
  heldFence(runId)?.token ?? null

/** A released or fenced invocation must never take another claim to cancel a run. */
export const beforeExecutorClaim = (runId: string): boolean => {
  const fence = executorFence.getStore()
  return !fence || (fence.runId === runId && !fence.fenced && fence.claim === undefined)
}

/** New dispatches must not escape an execution that already released its claim. */
export const invocationExecutorToken = (runId: string): string | null => {
  const fence = executorFence.getStore()
  if (!fence) return null
  if (fence.runId !== runId || fence.token === null || fence.fenced) throw new RunFencedError(runId)
  return fence.token
}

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
  retrySetup = false,
): Promise<boolean> => {
  const token = currentExecutorToken(runId)
  if (!token) return false
  const released = await prisma.$executeRaw`
    UPDATE runs
    SET executor_token = NULL, executor_heartbeat_at = NULL,
        setup_retry_at = CASE WHEN ${retrySetup} AND context_view_revision = 0 AND context_view IS NULL
                              THEN started_at ELSE NULL END
    WHERE id = ${runId}::uuid AND status = 'running' AND executor_token = ${token}::uuid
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
  retrySetup = false,
): Promise<boolean> => {
  try {
    return await handBackRunExecution(prisma, runId, retrySetup)
  } catch (error) {
    captureWorkerFault(error, 'run', 'executor_handback_failed')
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
  let checking = false
  let failures = 0
  let stopped = false
  const timer = setInterval(() => {
    if (stopped || checking || fence.fenced || fence.token === null) return
    checking = true
    void prisma
      .$executeRaw`
        UPDATE runs
        SET executor_heartbeat_at = now()
        WHERE id = ${runId}::uuid AND status = 'running' AND executor_token = ${fence.token}::uuid
      `
      .then((count) => {
        failures = 0
        if (count > 0 || stopped) return
        fence.fenced = true
        console.warn(
          `[worker] run ${runId} was taken over by another executor; abandoning it here`,
        )
      })
      .catch((error: unknown) => {
        failures += 1
        if (!stopped && failures >= 2) {
          captureWorkerFault(error, 'run', 'executor_heartbeat_failed')
        }
      })
      .finally(() => {
        checking = false
      })
  }, EXECUTOR_HEARTBEAT_MS)
  timer.unref()
  return { stop: () => {
    stopped = true
    clearInterval(timer)
  } }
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

type PersistedRunStatus = { terminal: boolean; suspended: boolean; fenceToken: string | null }

const persistRunStatus = async (prisma: PrismaClient | Prisma.TransactionClient,
  runId: string, status: RunStatus, fence = heldFence(runId)): Promise<PersistedRunStatus> => {
  const terminal =
    status === 'completed' || status === 'failed' || status === 'cancelled'
  // A parked run resumes as a new run. Release its fence with the park.
  const suspended = status === 'waiting_approval' || status === 'waiting_input'
  const data = {
    finishedAt: terminal ? new Date() : null,
    startedAt: status === 'running' ? new Date() : undefined,
    status,
    ...(suspended ? { executorToken: null } : {}),
  }
  // Read before the write below, because the suspended branch releases the
  // fence as part of parking the run — and the crash-state clear still has to
  // prove which executor is doing the clearing.
  const fenceToken = fence?.token ?? null
  if (fence === null) {
    // Admission owns a pending row under lock. Direct lifecycle callers have
    // no authority over a held execution or a terminal outcome either.
    await prisma.run.update({
      where: terminal ? { id: runId, executorToken: null, status: { in: ['pending', 'running'] } } : { id: runId },
      data,
    })
  } else {
    if (fence.fenced) throw new RunFencedError(runId)
    const { count } = await prisma.run.updateMany({
      where: { id: runId, executorToken: fence.token, status: 'running' },
      data,
    })
    if (count === 0) {
      // Zero rows means the row stopped carrying our token: another executor
      // took the run over. Its outcome is that executor's to write, so this one
      // records nothing — not this status, and not the release hook below.
      fence.fenced = true
      throw new RunFencedError(runId)
    }
  }

  return { terminal, suspended, fenceToken }
}

const finishRunStatusEffects = async (prisma: PrismaClient, runId: string, status: RunStatus,
  transport: PgRealtimeTransport | null, persisted: PersistedRunStatus): Promise<void> => {
  const { terminal, suspended, fenceToken } = persisted
  if (suspended) releaseExecutorFence(runId)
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
    // A thought steer is addressed to this execution, and a parked run is
    // over: the run that resumes it is a new one, so nothing waits for it.
    await dropUnreadThoughtSteers(prisma, runId, { mode: 'best-effort', status })
    const parked = await prisma.run.findUnique({ where: { id: runId }, select: { ticketWorkId: true } })
    if (parked?.ticketWorkId) await syncTicketWorking(prisma, transport, parked.ticketWorkId)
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

export const updateRunStatus = async (prisma: PrismaClient, runId: string, status: RunStatus,
  transport: PgRealtimeTransport | null): Promise<void> => {
  // A job cannot turn a missing, foreign or released token into an unfenced write.
  if (executorFence.getStore() && !heldFence(runId)) throw new RunFencedError(runId)
  const persisted = await persistRunStatus(prisma, runId, status)
  await finishRunStatusEffects(prisma, runId, status, transport, persisted)
}

/**
 * Win the run and its task before announcing failure or cancellation. A Stop
 * observed under this lock takes precedence over a pre-claim failure. Only a
 * refusal of unexecuted work may discard its wakes or answer outside hours.
 */
export const commitRunExit = async (
  prisma: PrismaClient,
  input: { runId: string; taskId: string } & CancellationOptions & (
    | { kind: 'refusal' | 'stop' }
    | { kind: 'failure'; beforeFailure?: (tx: Prisma.TransactionClient) => Promise<void> }
  ),
  transport: PgRealtimeTransport | null,
) => {
  const invocation = executorFence.getStore()
  if (invocation && (invocation.runId !== input.runId || invocation.fenced || invocation.claim === 'released')) return null
  const token = invocation?.token ?? null
  if (input.claimedUnstarted !== undefined && token === null) return null
  const claimedUnstarted = invocation?.claim === 'fresh' && input.claimedUnstarted === true
  const result = await prisma.$transaction(async tx => {
    const locked = await lockRunForExit(tx, input.runId, token, { ...input, claimedUnstarted })
    if (!locked) return null
    const discard = input.kind === 'refusal' && locked.discardWakes
    if (discard) await input.refusedWake?.settle(tx)
    const deliveryIds = discard ? await lockDiscardedRunWakes(tx, { runId: input.runId, claimedUnstarted }) : []
    let status: 'cancelled' | 'failed' = 'cancelled'
    if (input.kind === 'failure' && !locked.stopped) {
      await input.beforeFailure?.(tx)
      status = 'failed'
    }
    const fence = locked.token === null ? null : { runId: input.runId, token: locked.token, fenced: false }
    const persisted = await persistRunStatus(tx, input.runId, status, fence)
    await tx.task.update({ where: { id: input.taskId, runId: input.runId }, data: { status } })
    await skipDiscardedWakes(tx, { runIds: [input.runId], deliveryIds })
    return { persisted, status, unstoppedPending: locked.token === null && !locked.stopped }
  })
  if (!result) return null
  await finishRunStatusEffects(prisma, input.runId, result.status, transport, result.persisted)
  return { status: result.status, unstoppedPending: result.unstoppedPending }
}

export const cancelUnexecutedRun = async (
  prisma: PrismaClient, input: { runId: string; taskId: string } & CancellationOptions,
  transport: PgRealtimeTransport | null,
): Promise<boolean> => !!await commitRunExit(prisma, { ...input, kind: 'refusal' }, transport)

/** Park with the exact approval/checkpoint transaction; effects release the ambient fence only after commit. */
export const parkRunInTransaction = async (tx: Prisma.TransactionClient, prisma: PrismaClient,
  runId: string, status: 'waiting_approval' | 'waiting_input'): Promise<() => Promise<void>> => {
  const persisted = await persistRunStatus(tx, runId, status)
  return () => finishRunStatusEffects(prisma, runId, status, null, persisted)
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
    retrySetup?: true
    token: string
  }
  | {
    claimed: false
    /**
     * The run was claimable but its Stop was requested, so it was left
     * unclaimed: the caller ends it rather than executing it.
     */
    reason: 'cancel_requested'
    priorStatus: RunStatus
    token: null
  }
  | {
    claimed: false
    /** Terminal, suspended, held by a live executor, or (`priorStatus: null`) gone. */
    reason: 'not_claimable'
    priorStatus: RunStatus | null
    token: null
  }

// Atomic start claim: flips a still-claimable run to `running` and stamps this
// executor's fencing token in one compare-and-set statement
// (`claimRunExecution`, `@nessie/db`). A terminal run matches nothing, so a
// re-driven job for a finished run is not resurrected; nor is a run cancelled,
// suspended or claimed while the statement waited for its row lock — the
// conditions are evaluated on the locked row, not on a snapshot from before
// the wait.
//
// A `running` run is admitted only when its executor has gone silent for
// longer than the takeover window, measured on the database's clock. A refusal
// because a live executor holds it means the caller acks its job rather than
// nacking, because the work is being done, just not here.
//
// A claimable run whose Stop was requested is refused with `cancel_requested`
// by default, so it is never executed; `cancelRequested: 'admit'` is for a
// caller that honours the Stop itself under the claim (task sets).
//
// The same statement stores who the run takes steers from mid-run
// (`steeringRequesterOf`, decided by the caller), so a reader that sees the run
// `running` sees that answer with it. A caller that names nobody stores null:
// the run takes nothing mid-run.
export const claimRunForExecution = async (
  prisma: PrismaClient,
  runId: string,
  options: RunExecutionClaimOptions = {},
  authorize?: ((tx: Prisma.TransactionClient) => Promise<void>) | null,
): Promise<RunClaim> => {
  const token = randomUUID()
  const claim = authorize ? await prisma.$transaction(async tx => {
    await authorize(tx)
    return claimRunExecution(tx, runId, token, options)
  }) : await claimRunExecution(prisma, runId, token, options)
  if (!claim.claimed) return { ...claim, token: null }
  registerExecutorFence(runId, token, claim.priorStatus)
  return { claimed: true, priorStatus: claim.priorStatus, token, ...(claim.retrySetup ? { retrySetup: true } : {}) }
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

export { loadRunContext } from './run-context.js'
