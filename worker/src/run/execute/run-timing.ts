import type { PrismaClient } from '@prisma/client'
import type { InvocationRecord } from '@nessie/runtime'
import type { RunStatus } from '@nessie/schemas'
import { captureWorkerFault } from '../../instrument.js'

import {
  buildRunStageAttempts,
  buildRunStageTiming,
  loadRunStageFacts,
  type LocalAttemptTiming,
  type RecordedInvocation,
} from './run-timing-stages.js'
import type { RunContext } from './types.js'

// Per-run, wall-clock-only latency breakdown recorded at every terminal state
// so a slow run is diagnosable without re-instrumenting the pipeline. It answers
// "where did the time go?" — queue wait vs model inference vs tool execution —
// and carries NO cost data (raw usage/cost is Ledger's domain, commercial
// rating is UOA's). Timestamps are reused from data the run already produces:
// `Run.createdAt` (≈ enqueue, since run.create + enqueue share one transaction),
// the claim instant, per-invocation `latencyMs`, the local lane's attempt rows,
// and the loop's tool timing. The stage-by-stage record beside it is
// `run.stages` (`run-timing-stages.ts`).
export type RunTimingSummary = {
  // Enqueue → claim: how long the job waited in the queue before a worker
  // picked it up. A large value points at worker saturation, not the model.
  queueWaitMs: number
  // First claim → terminal wall time, including any gap while recovering.
  totalMs: number
  // Model execution time (main loop + delegated sub-agents). A cloud call is
  // its own measured latency; a local call is its attempt's accepted→terminal
  // span, the time the host held it, because the receipt carries no latency.
  inferenceMs: number
  inferenceCount: number
  // Aggregate tool-execution time. Tools within an iteration run concurrently,
  // so this sums per-tool spans and can exceed `totalMs` — it measures tool
  // work, not a wall-clock span.
  toolMs: number
  toolCount: number
}

export type RunTimingOutcome = 'completed' | 'failed' | 'cancelled'

const localSpanMs = (attempt: LocalAttemptTiming): number =>
  attempt.acceptedAt && attempt.terminalAt
    ? Math.max(0, attempt.terminalAt.getTime() - attempt.acceptedAt.getTime())
    : 0

export const summarizeRunTiming = (input: {
  enqueuedAt: Date
  claimedAt: Date
  finishedAt: Date
  invocations: InvocationRecord[]
  localAttempts: LocalAttemptTiming[]
  toolMs: number
  toolCount: number
}): RunTimingSummary => {
  const attempts = new Map(input.localAttempts.map((attempt) => [attempt.invocationId, attempt]))
  const timed = new Set<string>()
  let inferenceMs = 0
  for (const invocation of input.invocations) {
    const attempt = attempts.get(invocation.invocationId)
    if (attempt) timed.add(attempt.invocationId)
    inferenceMs += attempt ? localSpanMs(attempt) : Math.max(0, invocation.latencyMs ?? 0)
  }
  // A local call that never returned still held the host for its span.
  for (const attempt of input.localAttempts) {
    if (!timed.has(attempt.invocationId)) inferenceMs += localSpanMs(attempt)
  }
  return {
    queueWaitMs: Math.max(0, input.claimedAt.getTime() - input.enqueuedAt.getTime()),
    totalMs: Math.max(0, input.finishedAt.getTime() - input.claimedAt.getTime()),
    inferenceMs: Math.round(inferenceMs),
    inferenceCount: input.invocations.length,
    toolMs: Math.max(0, Math.round(input.toolMs)),
    toolCount: input.toolCount,
  }
}

// Structured, queryable record of the run's stage timing. The Run row has no
// metadata column, so — like `run.budget_exhausted` and `run.failed` — the
// summary is stored as a `TaskEvent` (owner-only ops surface reads these).
export const recordRunTimingEvent = async (
  prisma: PrismaClient,
  input: {
    taskId: string
    runId: string
    outcome: RunTimingOutcome
    summary: RunTimingSummary
  },
): Promise<void> => {
  await prisma.taskEvent.create({
    data: {
      eventType: 'run.timing',
      payload: {
        outcome: input.outcome,
        runId: input.runId,
        ...input.summary,
      },
      taskId: input.taskId,
    },
  })
}

/**
 * The run's invocation sink, and when each call reached it. Every call site —
 * the loop, the reviews, the notes, the workers — already pushes its
 * invocations here as the call returns, so the push is the one place that sees
 * each call finish without a second parameter threaded through all of them.
 * The stamp lives in this closure, never on the records, which are persisted.
 */
export type RunStageClock = {
  readonly invocations: InvocationRecord[]
  /** A resumed run's earlier calls: their record instant belongs to the earlier execution. */
  carryOver: (records: readonly InvocationRecord[]) => void
  markSetupDone: (priorStatus: RunStatus) => void
  recorded: () => RecordedInvocation[]
  setupDoneAt: () => Date | null
}

export const createRunStageClock = (): RunStageClock => {
  const recordedAt = new WeakMap<InvocationRecord, Date>()
  const carried = new WeakSet<InvocationRecord>()
  let setupDoneAt: Date | null = null
  const invocations: InvocationRecord[] = []
  Object.defineProperty(invocations, 'push', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: (...records: InvocationRecord[]): number => {
      const now = new Date()
      for (const record of records) if (!carried.has(record)) recordedAt.set(record, now)
      return Array.prototype.push.apply(invocations, records)
    },
  })
  return {
    invocations,
    carryOver: (records) => { for (const record of records) carried.add(record) },
    markSetupDone: (priorStatus) => {
      // Clients measure setup from the first pickup. A later attempt cannot
      // reconstruct when that first setup finished.
      if (priorStatus === 'pending') setupDoneAt ??= new Date()
    },
    recorded: () => invocations.map((invocation) => ({ invocation, recordedAt: recordedAt.get(invocation) ?? null })),
    setupDoneAt: () => setupDoneAt,
  }
}

const TERMINAL_OUTCOMES: ReadonlySet<string> = new Set<RunTimingOutcome>(['completed', 'failed', 'cancelled'])

/**
 * The terminal status the failure path left on the run. That path always
 * throws — it rethrows the run's error after writing the failed state — so its
 * outcome is read back rather than returned. Never throws: the caller is about
 * to rethrow the run's own error, which this must not replace.
 */
export const readRunTerminalOutcome = async (
  prisma: PrismaClient,
  runId: string,
): Promise<RunTimingOutcome | null> => {
  try {
    const run = await prisma.run.findUnique({ where: { id: runId }, select: { status: true } })
    return run && TERMINAL_OUTCOMES.has(run.status) ? run.status as RunTimingOutcome : null
  } catch (error) {
    console.error('[worker] failed to read the terminal status for run timing', runId, error)
    return null
  }
}

/**
 * Both timing records of a run that reached a terminal state in this
 * execution: `run.timing` (totals) and `run.stages` (each stage as an offset
 * from the trigger message). Best-effort: a timing write must never turn a
 * finished run into a failed one, so a failure is logged and swallowed.
 */
export const recordRunTimingEvents = async (
  prisma: PrismaClient,
  input: {
    context: Pick<RunContext, 'run' | 'task' | 'workerModelSnapshot' | 'memoryRecallLatencyMs'>
    outcome: RunTimingOutcome
    claimedAt: Date
    finishedAt: Date
    triggerMessageAt: Date
    clock: RunStageClock
    toolMs: number
    toolCount: number
  },
): Promise<void> => {
  const { context } = input
  try {
    const lane = context.workerModelSnapshot?.lane ?? null
    const facts = await loadRunStageFacts(prisma, { runId: context.run.id, local: lane === 'local' })
    // A resumed attempt can start minutes after the first tool ran. Keep the
    // attempt clock for execution limits, but measure both records from pickup.
    const claimedAt = facts.run?.firstClaimedAt ?? input.claimedAt
    await recordRunTimingEvent(prisma, {
      outcome: input.outcome,
      runId: context.run.id,
      summary: summarizeRunTiming({
        claimedAt,
        enqueuedAt: context.run.createdAt,
        finishedAt: input.finishedAt,
        invocations: input.clock.invocations,
        localAttempts: facts.localAttempts,
        toolCount: input.toolCount,
        toolMs: input.toolMs,
      }),
      taskId: context.task.id,
    })
    const stages = buildRunStageTiming({
      attempts: buildRunStageAttempts({
        calls: input.clock.recorded(),
        localAttempts: facts.localAttempts,
        origin: input.triggerMessageAt,
        runLane: lane,
      }),
      claimedAt,
      finishedAt: input.finishedAt,
      run: {
        createdAt: context.run.createdAt,
        decideClaimedAt: facts.run?.decideClaimedAt ?? null,
        decidedAt: facts.run?.decidedAt ?? null,
      },
      setupDoneAt: input.clock.setupDoneAt(),
      triggerMessageAt: input.triggerMessageAt,
    })
    await prisma.taskEvent.create({
      data: {
        eventType: 'run.stages',
        payload: { outcome: input.outcome, runId: context.run.id, ...stages,
          ...(context.memoryRecallLatencyMs === undefined ? {}
            : { memoryRecallLatencyMs: context.memoryRecallLatencyMs }) },
        taskId: context.task.id,
      },
    })
  } catch (timingError) {
    captureWorkerFault(timingError, 'run', 'run_timing_write_failed')
    console.error('[worker] failed to record run timing for run', context.run.id, timingError)
  }
}
