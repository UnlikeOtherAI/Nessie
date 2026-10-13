import { setTimeout as delay } from 'node:timers/promises'

import {
  DRAIN_STARTED_REASON,
  LOCK_RENEWAL_FAILED_REASON,
  QueueRetryAfterError,
  type QueueHandler,
  type QueueJob,
  type QueueJobClaim,
  type QueueNackDisposition,
  type QueueSubscription,
} from './queue-contract.js'

// One subscription's claim loop: when it claims, how many jobs it holds, and
// how each held job is renewed, drained, abandoned and settled. The statements
// themselves are `PgQueueProvider`'s, looked up on every call.

/** The statements a subscription drives. */
export type QueueClaimStatements = {
  acknowledge(claim: QueueJobClaim): Promise<boolean>
  claim(topic: string): Promise<QueueJob | null>
  nack(claim: QueueJobClaim, disposition: QueueNackDisposition): Promise<boolean>
  /** Milliseconds until the topic's earliest future `pending` job is due, by the database clock; null for none. */
  nextDueInMs(topic: string): Promise<number | null>
  renewLock(claim: QueueJobClaim, lockTtlSeconds: number): Promise<boolean>
}

type LockRenewalState = { lost: boolean }

type InFlightJob = {
  claim: QueueJobClaim
  // The single-writer gate over this job's terminal write. Exactly one of the
  // handler's own settle path and `abandon()`'s deadline nack may pass it; the
  // loser issues no statement at all. The flip is synchronous, so on a
  // single-threaded runtime the two can never both win however their pooled
  // connections interleave underneath — which is the whole point.
  //
  // What it earns is therefore "exactly one settle statement from THIS process
  // for THIS claim", not "exactly one settle per job". Neither `acknowledge`
  // nor `nack` is fenced on the lock — both match `(id, attempt)` — so a
  // process that has already lost the row to a re-claim writes nothing, and
  // lock renewal and the abort it raises on repeated failure keep the window
  // in which it could still be running narrow.
  claimSettle: () => boolean
  controller: AbortController
}

// A database error while claiming is the one wait that is a timer: there is
// nothing to be told about, only a connection to get back.
const CLAIM_ERROR_RETRY_MS = 1_000
// `setTimeout` clamps anything longer to 1 ms. A job further out than ~24 days
// re-arms when this fires, finding nothing due yet.
const MAX_TIMER_MS = 2_147_483_647
// Renew the lock at one third of its TTL so a handler that outlives the TTL
// (e.g. a long agentic run) keeps its claim and is never re-claimed and
// double-executed by another worker while still in flight.
const LOCK_RENEWAL_FRACTION = 3
// Two consecutive misses is one third of the TTL still unspent, so the handler
// is aborted while the lock it lost is (just) still nominally held, rather
// than after another worker has already been free to claim the row.
const MAX_CONSECUTIVE_LOCK_RENEWAL_FAILURES = 2

export const logQueueError = (message: string, error?: unknown): void => {
  if (error === undefined) {
    console.error(message)
    return
  }
  console.error(message, error)
}

/**
 * The loop claims only when it has been told to: at start (whatever was left
 * before this process came up), on a notification naming its topic, on a
 * listener reconnect, on the reconciliation sweep, when the earliest delayed
 * job on the topic falls due, and after every claim that found a job (the
 * topic may hold more). A claim that finds nothing leaves it idle; nothing
 * re-reads the table on a clock.
 */
export const startQueueSubscription = (input: {
  concurrency: number
  handler: QueueHandler
  lockTtlSeconds: number
  /** Hooks `wake` to the topic's notifications and the reconciliation sweep; returns the unhook. */
  register: (wake: () => void) => () => void
  signal?: AbortSignal
  statements: QueueClaimStatements
  topic: string
}): QueueSubscription => {
  const { concurrency, handler, statements, topic } = input
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new RangeError(`Queue subscription concurrency must be a positive integer, got ${concurrency}.`)
  }
  const externalSignal = input.signal
  // The drain gate. Checked before every claim and used to end an idle wait,
  // so a stopping worker never takes a job it has no time left to run. Each
  // in-flight job's own controller hears about it the moment `stop()` is
  // called (`forwardDrain` in `runClaimedJob`).
  const loopController = new AbortController()
  const inFlight = new Set<InFlightJob>()
  const running = new Set<Promise<void>>()
  let wanted = true
  let nudge: () => void = () => undefined
  let dueTimer: ReturnType<typeof setTimeout> | null = null

  const wake = (): void => {
    wanted = true
    nudge()
  }
  const unregister = input.register(wake)

  const stop = (): void => {
    if (!loopController.signal.aborted) {
      loopController.abort()
    }
  }
  // The caller's signal still stops the subscription. It additionally reaches
  // each in-flight handler, through the per-job controller in `runClaimedJob`.
  if (externalSignal?.aborted) {
    stop()
  } else {
    externalSignal?.addEventListener('abort', stop, { once: true })
  }

  // Resolves on a wake, on a finished job (a slot is free) or on the drain.
  // Created and armed synchronously after the loop's checks, so a wake can
  // never fall between "nothing to do" and the wait.
  const idle = (): Promise<void> => new Promise((resolve) => {
    const finish = (): void => {
      loopController.signal.removeEventListener('abort', finish)
      nudge = () => undefined
      resolve()
    }
    nudge = finish
    loopController.signal.addEventListener('abort', finish, { once: true })
  })

  const clearDueTimer = (): void => {
    if (dueTimer) clearTimeout(dueTimer)
    dueTimer = null
  }

  const armDueTimer = async (): Promise<void> => {
    let inMs: number | null = null
    try {
      inMs = await statements.nextDueInMs(topic)
    } catch (error) {
      // The reconciliation sweep finds the job once it is due.
      logQueueError(`Could not read the next due job on topic "${topic}"`, error)
    }
    clearDueTimer()
    if (inMs === null || loopController.signal.aborted) return
    dueTimer = setTimeout(wake, Math.min(Math.max(inMs, 0), MAX_TIMER_MS))
    dueTimer.unref()
  }

  const done = (async () => {
    try {
      while (!loopController.signal.aborted) {
        if (!wanted || running.size >= concurrency) {
          await idle()
          continue
        }
        wanted = false
        let job: QueueJob | null
        try {
          job = await statements.claim(topic)
        } catch (error) {
          logQueueError(`Queue subscription loop error for topic "${topic}"`, error)
          wanted = true
          await delay(CLAIM_ERROR_RETRY_MS, undefined, { signal: loopController.signal }).catch(() => undefined)
          continue
        }
        if (!job) {
          await armDueTimer()
          continue
        }
        // A job claimed in the same tick the drain began still runs: it is
        // told about the drain at once and settled like any other.
        wanted = true
        const claimed = job
        const run: Promise<void> = runClaimedJob({
          drainSignal: loopController.signal, externalSignal, handler, inFlight, job: claimed,
          lockTtlSeconds: input.lockTtlSeconds, statements,
        })
          .catch((error: unknown) => logQueueError(`Queue job ${claimed.id} failed outside its handler`, error))
          .finally(() => {
            running.delete(run)
            nudge()
          })
        running.add(run)
      }
    } finally {
      unregister()
      clearDueTimer()
      await Promise.all(running)
    }
  })().catch((error: unknown) => {
    logQueueError(`Queue subscription stopped unexpectedly for topic "${topic}"`, error)
  })

  return {
    abandon: async (reason: string): Promise<void> => {
      stop()
      await Promise.all([...inFlight].map(async (entry) => {
        // Nack before the handler settles, on purpose: the caller is out of
        // time (a drain deadline), and the row must be re-claimable now rather
        // than after the five-minute lock TTL burns down. The controller is
        // normally aborted already — the drain raised it via `forwardDrain` —
        // so `signal.reason` keeps saying `worker_drain_started`; it carries
        // `reason` only when nothing aborted first.
        entry.controller.abort(new Error(reason))
        // A job whose handler resolved in the same tick the deadline fired has
        // already taken the settle, and its acknowledge may still be in flight:
        // nacking on top of it is the double execution this gate exists to
        // close. The handler ran to completion, so `done` is the right outcome.
        if (!entry.claimSettle()) return
        // Fenced on the claim like every other settle: a deadline that fires
        // after a successor re-claimed the row releases nothing. A release,
        // because running out of drain time is the worker's doing, not the
        // job's: it costs the job no attempt.
        await statements.nack(entry.claim, { kind: 'release', reason }).catch((error: unknown) => {
          logQueueError(`Failed to nack abandoned queue job ${entry.claim.id}`, error)
        })
      }))
    },
    done,
    stop,
  }
}

/**
 * What a job whose handler threw owes the queue (`QueueNackDisposition`):
 *
 * - A lost claim is a failure, whatever was thrown: this process no longer
 *   speaks for the row, and if a successor holds it the fence refuses the nack.
 * - A `QueueRetryAfterError` defers with its producer's reason and deadline,
 *   during a drain too: the wait it names is owed to whichever worker claims
 *   the job next.
 * - Anything else thrown once the drain began is a release. The handler was
 *   told to wind down, and a deploy is no reason to spend one of a job's
 *   attempts; a job that keeps failing is still dead-lettered by the attempts
 *   it spends outside drains.
 * - Otherwise it is a failure.
 */
const handlerErrorDisposition = (
  error: unknown,
  state: { draining: boolean; lockLost: boolean },
): QueueNackDisposition => {
  if (state.lockLost) return { kind: 'failure', reason: LOCK_RENEWAL_FAILED_REASON }
  if (error instanceof QueueRetryAfterError) {
    return { kind: 'defer', reason: error.reason, retryAfterMs: error.delayMs, expiresAt: error.expiresAt }
  }
  const reason = error instanceof Error ? error.message : 'Unknown queue failure'
  return state.draining ? { kind: 'release', reason } : { kind: 'failure', reason }
}

const runClaimedJob = async (input: {
  drainSignal: AbortSignal
  externalSignal: AbortSignal | undefined
  handler: QueueHandler
  inFlight: Set<InFlightJob>
  job: QueueJob
  lockTtlSeconds: number
  statements: QueueClaimStatements
}): Promise<void> => {
  const { drainSignal, externalSignal, job, statements } = input
  const controller = new AbortController()
  const forwardAbort = (): void => {
    controller.abort(externalSignal?.reason)
  }
  // A drain that has begun reaches the handler immediately — the job already
  // running when `stop()` was called (the listener) and one claimed in the
  // same tick the drain started (the `aborted` branch). Waiting for the
  // deadline instead gives a long agentic run no window in which to checkpoint.
  const forwardDrain = (): void => {
    if (!controller.signal.aborted) {
      controller.abort(new Error(DRAIN_STARTED_REASON))
    }
  }
  if (externalSignal?.aborted) {
    forwardAbort()
  } else {
    externalSignal?.addEventListener('abort', forwardAbort, { once: true })
  }
  if (drainSignal.aborted) {
    forwardDrain()
  } else {
    drainSignal.addEventListener('abort', forwardDrain, { once: true })
  }

  let settleClaimed = false
  const entry: InFlightJob = {
    claim: job,
    claimSettle: (): boolean => {
      if (settleClaimed) return false
      settleClaimed = true
      return true
    },
    controller,
  }
  input.inFlight.add(entry)
  const renewal: LockRenewalState = { lost: false }

  // Decide the outcome first, write it second, so an acknowledge that itself
  // throws never falls into the nack arm and there is one point at which the
  // terminal write is claimed.
  let outcome: { kind: 'acknowledge' } | { kind: 'nack'; disposition: QueueNackDisposition }
  try {
    await withLockRenewal(statements, job, input.lockTtlSeconds, { controller, state: renewal }, () =>
      input.handler(job, { signal: controller.signal }),
    )
    // Lock loss outranks a completed handler: the claim is gone, so this
    // process may no longer speak for the row. Otherwise a handler that ran to
    // completion is acked — including during a drain.
    outcome = renewal.lost
      ? { kind: 'nack', disposition: { kind: 'failure', reason: LOCK_RENEWAL_FAILED_REASON } }
      : { kind: 'acknowledge' }
  } catch (error) {
    outcome = {
      kind: 'nack',
      // The subscription's own signal stops the loop too, so the drain signal
      // covers both ways a worker winds down.
      disposition: handlerErrorDisposition(error, { draining: drainSignal.aborted, lockLost: renewal.lost }),
    }
  }

  try {
    // The single writer wins here or nowhere. Losing means `abandon()` has
    // already nacked this row on the drain deadline and a successor may
    // already hold it, so this outcome is discarded rather than written.
    if (!entry.claimSettle()) {
      return
    }
    if (outcome.kind === 'acknowledge') {
      await statements.acknowledge(job)
    } else {
      await statements.nack(job, outcome.disposition)
    }
  } catch (error) {
    logQueueError(`Failed to settle queue job ${job.id}`, error)
  } finally {
    externalSignal?.removeEventListener('abort', forwardAbort)
    drainSignal.removeEventListener('abort', forwardDrain)
    input.inFlight.delete(entry)
  }
}

const withLockRenewal = async (
  statements: QueueClaimStatements,
  claim: QueueJobClaim,
  lockTtlSeconds: number,
  lock: { controller: AbortController; state: LockRenewalState },
  run: () => Promise<void>,
): Promise<void> => {
  const renewalIntervalMs = Math.max(1_000, Math.floor((lockTtlSeconds * 1000) / LOCK_RENEWAL_FRACTION))
  let consecutiveFailures = 0
  let renewing = false
  const timer = setInterval(() => {
    if (renewing || lock.state.lost) {
      return
    }
    renewing = true
    void statements.renewLock(claim, lockTtlSeconds)
      .then((renewed) => {
        if (renewed) {
          consecutiveFailures = 0
          return
        }
        consecutiveFailures += 1
        logQueueError(
          `Lock renewal for queue job ${claim.id} matched no processing row (${consecutiveFailures} consecutive)`,
        )
      })
      .catch((error: unknown) => {
        consecutiveFailures += 1
        logQueueError(`Failed to renew lock for queue job ${claim.id} (${consecutiveFailures} consecutive)`, error)
      })
      .finally(() => {
        renewing = false
        if (lock.state.lost || consecutiveFailures < MAX_CONSECUTIVE_LOCK_RENEWAL_FAILURES) {
          return
        }
        lock.state.lost = true
        clearInterval(timer)
        logQueueError(
          `Lost the lock on queue job ${claim.id} after ${consecutiveFailures} consecutive `
          + 'renewal failures; aborting the handler and releasing the job',
        )
        lock.controller.abort(new Error(LOCK_RENEWAL_FAILED_REASON))
      })
  }, renewalIntervalMs)
  // Renewal is a background keep-alive; it must never hold the event loop open.
  timer.unref()
  try {
    await run()
  } finally {
    clearInterval(timer)
  }
}
