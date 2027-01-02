import { runClaimableSql } from '@nessie/db'
import { QueueRetryAfterError, type DeepWaterHandoffRunLocator, type InvocationRecord } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { DeepWaterHandoffGuard } from '../deepwater-handoff-guard.js'
import { shouldRetryRunWithoutTerminalizing, type QueueAttempt } from '../tool-execution-errors.js'
import { DEFAULT_CACHE_READ_WEIGHT, meterSpend } from '../loop-budget.js'
import type { LoopResult } from '../agentic-loop.js'
import { RunDrainedError } from '../loop-resume.js'
import { settleUnsuccessfulRunLearning } from '../memory-outcomes.js'
import type { DocumentStreamRecorder } from './document-stream.js'
import type { AgentPresenceRegistry } from '../pa-tools/collaboration-presence-registry.js'
import { isTemporaryRunAuthorityFailure } from '../run-live-authority.js'
import { beforeExecutorClaim, handBackRunExecutionForRetry, RunFencedError } from './lifecycle.js'
import { handleRunFailurePath } from './run-failure-path.js'
import { readRunTerminalOutcome, recordRunTimingEvents, type RunStageClock } from './run-timing.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import type { ExecutionDependencies, RunContext, RunPlanContext } from './types.js'

// How a run job ends once it has started: a thrown run is failed, handed back
// for a retry or a drain, or left to the executor that fenced this one out; and
// every exit, thrown or not, stops the heartbeat, settles the recorders and
// times a run that reached a terminal state here.

/**
 * What one execution of a run job has established so far. The claim, the
 * execution and the dispositions below each advance it, and the dispositions
 * read it to decide what an exit owes.
 */
export type RunJobState = {
  /**
   * This attempt’s start, including a takeover. Null on every path that
   * returns before claiming (no model to run on, lost claim), so those non-runs
   * emit no timing.
   */
  claimedAt: Date | null
  resumed: boolean
  /** Fresh setup only, cleared before the first provider dispatch or any outcome. */
  beforeFirstDispatch: boolean
  deepWaterHandoffGuard: DeepWaterHandoffGuard | null
  /**
   * Started by the claim, stopped on every exit. Null on every path that
   * returns before claiming, which is exactly the set of paths with no claim
   * to keep alive.
   */
  heartbeat: { stop: () => void } | null
  loopResult: LoopResult | null
  planContext: RunPlanContext | null
  streamStarted: boolean
  /**
   * Set only where the run actually reaches a terminal state, so a
   * retry-throw (run left `running`) also emits no timing.
   */
  terminalOutcome: 'completed' | 'failed' | 'cancelled' | null
}

export const createRunJobState = (): RunJobState => ({
  claimedAt: null,
  resumed: false,
  beforeFirstDispatch: false,
  deepWaterHandoffGuard: null,
  heartbeat: null,
  loopResult: null,
  planContext: null,
  streamStarted: false,
  terminalOutcome: null,
})

type RunJobRecorders = {
  documentStream: DocumentStreamRecorder
  presence: AgentPresenceRegistry
  thinkingRecorder: ThinkingRecorder
}

/**
 * The run threw. Fail it through the failure path, or — when the failure path
 * rethrows — hand the claim back for a drain or an intentional retry, stop
 * quietly when another executor fenced this one out, and otherwise time the
 * terminal state the failure path wrote before rethrowing.
 */
export const settleRunJobError = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  state: RunJobState,
  input: RunJobRecorders & {
    caughtError: unknown
    handoffLocator: DeepWaterHandoffRunLocator | null
    invocations: InvocationRecord[]
    queueAttempt: QueueAttempt
  },
): Promise<void> => {
  try {
    state.terminalOutcome = await handleRunFailurePath(deps, payload, context, {
      caughtError: input.caughtError,
      deepWaterHandoffGuard: state.deepWaterHandoffGuard,
      documentStream: input.documentStream,
      handoffLocator: input.handoffLocator,
      invocations: input.invocations,
      stopStats: state.loopResult ?? {
        ...meterSpend(input.invocations, DEFAULT_CACHE_READ_WEIGHT),
        wallclockMs: state.claimedAt ? Math.max(0, Date.now() - state.claimedAt.getTime()) : 0,
        iterations: context.loopProgress?.iterations
          ?? input.invocations.filter(call => call.operationType === 'chat').length,
        toolCallsUsed: context.loopProgress?.toolCallsUsed ?? 0,
      },
      planContext: state.planContext,
      presence: input.presence,
      queueAttempt: input.queueAttempt,
      streamStarted: state.streamStarted,
      thinkingRecorder: input.thinkingRecorder,
    })
  } catch (failureError) {
    // A fenced-out executor stops here and the job is acked: another executor
    // owns this run and will write its outcome, so neither a failure status
    // from this one nor a queue redelivery is wanted. Every other error keeps
    // the failure path's own contract (terminalize, or rethrow for a retry).
    if (failureError instanceof RunDrainedError) {
      // Hand the run back before the throw reaches the queue, so the nacked
      // job's next claimant does not have to wait out the takeover window to
      // pick up a run this worker has already stopped executing. It resumes
      // from the most recent crash checkpoint that became durable — normally
      // the boundary the loop stopped at, but a write that was skipped, fenced
      // out or failed leaves an older one, or none, and then the run replays
      // from its prompt (`createCrashCheckpointWriter`).
      state.heartbeat?.stop()
      state.heartbeat = null
      const handedBack = await handBackRunExecutionForRetry(deps.prisma, context.run.id)
      if (!handedBack) {
        console.warn(
          `[worker] run ${context.run.id} was already handed to another executor during drain`,
        )
        return
      }
      console.log(
        `[worker] draining: handed run ${context.run.id} back at its crash checkpoint`,
      )
      throw failureError
    }
    if (
      failureError instanceof QueueRetryAfterError
      || shouldRetryRunWithoutTerminalizing(failureError, input.queueAttempt)
    ) {
      // This throw deliberately nacks the queue job. Stop this execution's
      // heartbeat and release its fenced run claim first, otherwise the
      // immediately re-delivered queue attempt sees a fresh heartbeat,
      // mistakes this stopped executor for a live one, and acknowledges the
      // retry without doing any work. The hand-back leaves both crash state
      // and tool-effect claims intact for the successor.
      state.heartbeat?.stop()
      state.heartbeat = null
      // Record a setup retry in the fenced release itself. If Postgres is down,
      // the same takeover delay protects both writes and keeps the job queued.
      const retrySetup = state.beforeFirstDispatch && isTemporaryRunAuthorityFailure(failureError)
      const handedBack = await handBackRunExecutionForRetry(deps.prisma, context.run.id, retrySetup)
      if (!handedBack) {
        // Authority can defer again between admission and reclaiming a handed-back run.
        // A losing executor must never requeue another executor's work.
        if (beforeExecutorClaim(context.run.id)) {
          const [available] = await deps.prisma.$queryRaw<{ id: string }[]>`
            SELECT id FROM runs WHERE id = ${context.run.id}::uuid AND ${runClaimableSql('runs')}`
          if (available) throw failureError
        }
        console.warn(
          `[worker] run ${context.run.id} was already claimed by another executor during retry`,
        )
        return
      }
      console.log(
        `[worker] retrying: handed run ${context.run.id} back at its crash checkpoint`,
      )
      throw failureError
    }
    if (!(failureError instanceof RunFencedError)) {
      // The failure path wrote the terminal state before rethrowing; time it.
      state.terminalOutcome = await readRunTerminalOutcome(deps.prisma, context.run.id)
      throw failureError
    }
    console.warn(
      `[worker] run ${context.run.id} finished on another executor; nothing written here`,
    )
  }
}

/**
 * Every exit path, thrown or not: stop the heartbeat, flush the recorders and
 * time a run that reached a terminal state in this execution.
 */
export const finishRunJob = async (
  deps: ExecutionDependencies,
  context: RunContext,
  state: RunJobState,
  input: RunJobRecorders & { payload: RunExecuteJobPayload; stageClock: RunStageClock; triggerMessageAt: Date },
): Promise<void> => {
  // The claim this executor no longer needs. (The fencing token itself needs
  // no cleanup: it lives in this job's async context and goes with it.)
  state.heartbeat?.stop()
  // Flush whatever thought process is still buffered, on every exit path
  // (completion, classified stop, crash, retry-throw). Idempotent and
  // error-swallowing by construction, so it can never mask a run outcome.
  await context.cardPreviews?.reset()
  await input.thinkingRecorder.close()
  await input.documentStream.close()
  // Off every page the run was on, whichever way it ended. Idempotent.
  await input.presence.leaveAll()

  // Record the run's timing (`run.timing` totals and `run.stages`) at every
  // terminal state (completion and failure), reusing timestamps the run
  // already produced. Skipped when the run never reached terminal in this
  // execution: a pre-claim early return (`claimedAt` null) or a retry-throw
  // that leaves the run `running` (`terminalOutcome` null). Best-effort
  // inside: a timing write must never turn a finished run into a failed one.
  if (state.claimedAt && state.terminalOutcome) {
    await recordRunTimingEvents(deps.prisma, {
      claimedAt: state.claimedAt,
      resumed: state.resumed,
      clock: input.stageClock,
      context,
      finishedAt: new Date(),
      outcome: state.terminalOutcome,
      toolCount: state.loopResult?.toolCallsUsed ?? 0,
      toolMs: state.loopResult?.toolMs ?? 0,
      triggerMessageAt: input.triggerMessageAt,
    })
  }
  // A run that failed or was cancelled here: `fail` for the memories it
  // applied, and an episode of what it tried. Best effort inside.
  if (state.terminalOutcome === 'failed' || state.terminalOutcome === 'cancelled') {
    await settleUnsuccessfulRunLearning(deps, input.payload, context)
  }
}
