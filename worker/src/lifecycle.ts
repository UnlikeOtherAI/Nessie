import { setTimeout as delay } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import type { QueueSubscription } from '@nessie/runtime'

// Nacking on the deadline is the point: another worker re-claims the job now
// instead of waiting out the five-minute lock TTL of a process that has exited.
export const WORKER_DRAIN_TIMEOUT_REASON = 'worker_drain_timeout'

export const DEFAULT_WORKER_DRAIN_TIMEOUT_MS = 25_000

// The second, shorter window is shared by deadline nacks and abandoned
// handlers' final writes before the caller closes their pool and Prisma client.
// A completed nack can release the row promptly; an unfinished nack leaves the
// claim held until its lock expires. A handler's final writes (releasing the
// run's executor claim, its terminal status) can throw on a closed pool and
// leave a successor looking at a run "held by a live executor" that no longer
// exists.
//
// Bounded rather than open-ended: a handler parked in an await nothing can
// interrupt would otherwise hold SIGTERM open until the platform SIGKILLs the
// process, which loses strictly more than closing under one straggler does.
// 25 s + 5 s stays comfortably inside the sixty-second grace invariant 6 names.
export const DEFAULT_WORKER_ABANDON_SETTLE_MS = 5_000

// The third and last window: how long `stop()` will wait for the transports
// themselves to close once the drain is over. `pool.end()` resolves only when
// every checked-out client has been returned, so an abandoned handler whose
// final write is blocked on a row lock the successor now holds keeps its client
// out indefinitely — and an unbounded close hands back exactly what the settle
// window was bounded to prevent: the process outlives its termination grace and
// is SIGKILLed anyway, which loses more than closing under a straggler does.
//
// 25 s drain + 5 s settle + 10 s teardown is 40 s, comfortably inside the sixty
// seconds invariant 6 names.
export const DEFAULT_WORKER_TEARDOWN_TIMEOUT_MS = 10_000

// Read straight from the environment rather than through `@nessie/config`'s
// `ConfigEnvMap`: the worker is the only consumer, and the config module is
// being edited by a sibling change in the same programme. A bad value would
// otherwise become a NaN deadline (`Promise.race` resolving immediately, so
// every drain aborts its handler), hence the finite/positive guard.
export const resolveDrainTimeoutMs = (
  env: NodeJS.ProcessEnv = process.env,
): number => {
  const configured = Number(env['NESSIE_WORKER_DRAIN_TIMEOUT_MS'])
  return Number.isFinite(configured) && configured > 0
    ? configured
    : DEFAULT_WORKER_DRAIN_TIMEOUT_MS
}

// How many runs (`run.execute`) and engagement decisions (`orchestrate.decide`)
// one worker process holds at once. Each in-flight run keeps its own queue
// lease, drain signal and settle; the database pool is shared, so raise
// `NESSIE_DB_POOL_MAX` with it. Read here, like the drain timeout, because only
// the worker reads it. A malformed value refuses to start rather than silently
// running one job at a time.
export const DEFAULT_WORKER_RUN_CONCURRENCY = 4

export const resolveRunConcurrency = (env: NodeJS.ProcessEnv = process.env): number => {
  const raw = env['NESSIE_WORKER_RUN_CONCURRENCY']
  if (raw === undefined || raw.trim() === '') return DEFAULT_WORKER_RUN_CONCURRENCY
  const configured = Number(raw)
  if (!Number.isSafeInteger(configured) || configured < 1) {
    throw new Error(`NESSIE_WORKER_RUN_CONCURRENCY must be a positive integer, got "${raw}".`)
  }
  return configured
}

// How often to dead-letter the rows `claimNextJob`'s timeout arm now refuses:
// `processing`, past their lock and already at `max_attempts`. Without the
// sweep those rows sit `processing` forever once the claim stops re-taking
// them.
export const DEAD_QUEUE_SWEEP_INTERVAL_MS = 60_000

// How often the queue is reconciled against the table. The claim loops are
// woken by notifications, which are lost only while the listener is down — and
// a reconnect already claims — so this pass finds work only when something
// else went wrong: a job whose holder died with its lock, or a write that made
// a job claimable without announcing it. It is never the pace of a job.
export const QUEUE_RECONCILE_INTERVAL_MS = 60_000

// Both sweeps are set-based reads or writes, so every replica may run them on
// its own interval: a second instance's pass is a no-op for what this one
// already did. The in-flight flag is per process and correct that way — it
// only stops one process stacking overlapping passes on a slow database, and
// nothing outside this process needs to see it.
const startQueueSweep = (
  label: string,
  sweep: () => Promise<unknown>,
  intervalMs: number,
): ReturnType<typeof setInterval> => {
  let inFlight = false

  return setInterval(() => {
    if (inFlight) {
      return
    }

    inFlight = true
    void sweep()
      .catch((error: unknown) => {
        console.error(`[worker.${label}] failed`, error)
      })
      .finally(() => {
        inFlight = false
      })
  }, intervalMs)
}

export const startDeadQueueJobSweep = (
  sweep: () => Promise<unknown>,
  options: { intervalMs?: number } = {},
): ReturnType<typeof setInterval> =>
  startQueueSweep('queue-dead-sweep', sweep, options.intervalMs ?? DEAD_QUEUE_SWEEP_INTERVAL_MS)

export const startQueueReconcileSweep = (
  reconcile: () => Promise<unknown>,
  options: { intervalMs?: number } = {},
): ReturnType<typeof setInterval> =>
  startQueueSweep('queue-reconcile', reconcile, options.intervalMs ?? QUEUE_RECONCILE_INTERVAL_MS)

export type DrainResult = {
  // True when at least one deadline nack did not finish inside the shared
  // post-drain window. Its job may still be held until the lease expires.
  abandonTimedOut: boolean
  // True when an abandoned handler was still running when the shared window
  // expired. Teardown may close a transport it still needs.
  settleTimedOut: boolean
  // True when the deadline passed with handlers still running, so their jobs
  // were abandoned rather than acked.
  timedOut: boolean
}

// Wait for `settled`, giving up after `timeoutMs`; true means the deadline won.
// The timer is released either way, so a wait that finished early does not hold
// the event loop open for the rest of its window.
const raceDeadline = async (settled: Promise<unknown>, timeoutMs: number): Promise<boolean> => {
  const deadline = new AbortController()
  const timedOut = await Promise.race([
    settled.then(() => false),
    delay(timeoutMs, true, { signal: deadline.signal }).catch(() => false),
  ])
  deadline.abort()
  return timedOut
}

// Graceful half first: every subscription stops claiming AND tells the job it
// already holds that the drain has begun, so a handler that knows how to wind
// down spends the whole grace window doing it rather than hearing about it at
// the end. A handler that ignores the signal runs to completion and is acked,
// exactly as before.
//
// Only when the deadline passes are the jobs released — and then the drain
// still waits, briefly, for those handlers to fall out, because the caller's
// next act is to close the pool and the Prisma client they are writing through.
export const drainQueueSubscriptions = async (
  subscriptions: readonly QueueSubscription[],
  options: { settleMs?: number; timeoutMs?: number } = {},
): Promise<DrainResult> => {
  for (const subscription of subscriptions) {
    subscription.stop()
  }

  if (subscriptions.length === 0) {
    return { abandonTimedOut: false, settleTimedOut: false, timedOut: false }
  }

  const drained = Promise.allSettled(subscriptions.map((subscription) => subscription.done))
  const timedOut = await raceDeadline(drained, options.timeoutMs ?? resolveDrainTimeoutMs())

  if (!timedOut) {
    return { abandonTimedOut: false, settleTimedOut: false, timedOut: false }
  }

  // Nacking is itself a database write and can stall on an unavailable pool or
  // row lock. It and handler settlement share the same five-second budget;
  // neither can extend the process's shutdown grace indefinitely.
  const settleMs = options.settleMs ?? DEFAULT_WORKER_ABANDON_SETTLE_MS
  const settleDeadline = performance.now() + settleMs
  const abandoned = Promise.allSettled(
    subscriptions.map((subscription) => subscription.abandon(WORKER_DRAIN_TIMEOUT_REASON)),
  )
  const abandonTimedOut = await raceDeadline(abandoned, settleMs)

  // A completed nack may make a row re-claimable; a stalled one leaves release
  // unconfirmed. Spend only the remainder of this same window on handlers'
  // final writes before their transports disappear. `done` resolves only once
  // each handler has settled and its subscription loop has exited.
  const settleTimedOut = await raceDeadline(
    drained,
    Math.max(0, settleDeadline - performance.now()),
  )

  return { abandonTimedOut, settleTimedOut, timedOut: true }
}

export type TeardownStep = {
  close: () => Promise<unknown>
  label: string
}

export type TeardownResult = {
  // The steps that had not finished when the deadline won. Empty on a clean
  // close, and named rather than counted so the log says which transport hung.
  unfinished: string[]
  // True when the hard deadline is what ended the teardown, rather than the
  // transports closing.
  timedOut: boolean
}

// The teardown, under a hard deadline. Steps finish in order while time remains.
// If one hangs, every remaining close is still attempted once at the deadline:
// in an embedded worker there is no process exit to release its Prisma lease.
// The whole sequence shares one budget, so a straggler cannot hold shutdown
// open past the platform's grace.
//
// A step that rejects is logged and does not stop the ones after it. A hung
// close must not strand later resources in an embedded worker either.
export const closeTransportsWithDeadline = async (
  steps: readonly TeardownStep[],
  options: { timeoutMs?: number } = {},
): Promise<TeardownResult> => {
  const timeoutMs = options.timeoutMs ?? DEFAULT_WORKER_TEARDOWN_TIMEOUT_MS
  const unfinished = new Set(steps.map((step) => step.label))
  const started = new Map<number, Promise<void>>()

  const closeOnce = (index: number): Promise<void> => {
    const existing = started.get(index)
    if (existing) return existing
    const step = steps[index]!
    const closing = (async () => {
      try {
        await step.close()
      } catch (error) {
        console.error(`[worker.teardown] ${step.label} failed to close`, error)
      } finally {
        unfinished.delete(step.label)
      }
    })()
    started.set(index, closing)
    return closing
  }

  const closed = (async () => {
    for (let index = 0; index < steps.length; index += 1) {
      await closeOnce(index)
    }
  })()

  const timedOut = await raceDeadline(closed, timeoutMs)
  if (timedOut) {
    const unfinishedAtDeadline = [...unfinished]
    for (let index = 0; index < steps.length; index += 1) {
      if (!started.has(index)) void closeOnce(index)
    }
    console.warn(
      `[worker.teardown] hard deadline of ${timeoutMs}ms ended the shutdown with `
      + `${unfinishedAtDeadline.join(', ')} unfinished; remaining close attempts were started `
      + 'without waiting.',
    )
    return { timedOut, unfinished: unfinishedAtDeadline }
  }

  return { timedOut, unfinished: [...unfinished] }
}

// `SIGINT` and `SIGTERM` are both registered, so an operator pressing Ctrl-C
// during an orchestrator's `SIGTERM` drain used to call `stop()` twice and get
// two concurrent drains: the second `pool.end()` is rejected by pg
// ("Called end on pool more than once"), and because the signal handler calls
// `stop()` as a floating promise that surfaced as an unhandled rejection —
// which on this runtime ends the process abruptly, precisely the death the
// drain exists to avoid.
//
// Memoised, the second signal joins the first shutdown and waits for the same
// promise instead of starting another one. The promise is kept after it settles
// as well, so a late third caller gets the finished shutdown rather than a
// replay of it.
export const memoiseShutdown = (run: () => Promise<void>): (() => Promise<void>) => {
  let started: Promise<void> | null = null

  return (): Promise<void> => {
    started ??= run()
    return started
  }
}

type WorkerShutdownSignal = 'SIGINT' | 'SIGTERM'

type WorkerShutdownSignalTarget = {
  on: (signal: WorkerShutdownSignal, listener: () => void) => void
  off: (signal: WorkerShutdownSignal, listener: () => void) => void
  exit: () => void
}

/** Keep both signals handled until the shared shutdown promise settles. */
export const registerStandaloneShutdownSignals = (
  stop: () => Promise<void>,
  target: WorkerShutdownSignalTarget = {
    on: (signal, listener) => { process.on(signal, listener) },
    off: (signal, listener) => { process.off(signal, listener) },
    exit: () => { process.exit(0) },
  },
): (() => void) => {
  const shutdown = (signal: WorkerShutdownSignal): void => {
    void stop()
      .catch((error: unknown) => {
        console.error(`[worker.shutdown] ${signal} shutdown failed`, error)
      })
      .finally(target.exit)
  }
  const onSigint = (): void => shutdown('SIGINT')
  const onSigterm = (): void => shutdown('SIGTERM')
  target.on('SIGINT', onSigint)
  target.on('SIGTERM', onSigterm)
  return () => {
    target.off('SIGINT', onSigint)
    target.off('SIGTERM', onSigterm)
  }
}
