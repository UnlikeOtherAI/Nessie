// What the queue is, with no statement in sight. `queue.ts` is how Postgres
// does it and re-exports everything here, so a consumer keeps importing the
// queue from one place.

export type QueueJob = {
  attempt: number
  enqueuedAt: string
  id: string
  maxAttempts: number
  payload: unknown
  topic: string
}

// One worker's hold on a row, not the row. `claimNextJob` increments `attempt`
// on every claim and returns it, so `(id, attempt)` is the claim's identity: a
// superseded owner still knows the id, but never the attempt the row carries
// now. Every statement that speaks for a claim — renewal and both settles — is
// fenced on the pair, so a settle from a worker whose lease expired and whose
// job another instance re-claimed matches zero rows instead of flipping a job
// somebody else is running back to `pending`, or marking it `done` mid-run.
export type QueueJobClaim = {
  attempt: number
  id: string
  topic: string
}

export type QueueHandlerContext = {
  // Aborted when the subscription's own signal aborts, when the job's lock is
  // lost, or when a drain BEGINS — not when it runs out of time. A long handler
  // (an agentic run) should reach its cancel/checkpoint path on it, and it only
  // gets to do that if it is told at the start of the grace window rather than
  // at the end of it.
  //
  // What ignoring it costs depends on WHY it aborted, and the three reasons
  // differ:
  //
  // - **Drain begun.** A warning, not a verdict. A handler that ignores it runs
  //   to completion and is acked exactly as before.
  // - **Lock lost.** The job is already gone. Two consecutive renewal failures
  //   abort the handler precisely because the claim is no longer ours, and the
  //   settle that follows is a nack, not an ack — so ignoring this one does not
  //   keep the claim, it only wastes the rest of the work. If a successor has
  //   re-claimed the row, even that nack is refused by the fence.
  // - **Deadline (`abandon`).** The job is taken away outright.
  signal: AbortSignal
}

export type QueueHandler = (job: QueueJob, context: QueueHandlerContext) => Promise<void>

// The handle `subscribe` hands back. `stop()` is the graceful half of a drain:
// the loop takes no new job, every job it holds is told the drain has begun
// (its `context.signal` aborts), and `done` resolves once each of them has been
// acked or nacked. `abandon()` is the ungraceful half, for a caller that has
// run out of patience: it releases every job still held.
export type QueueSubscription = {
  abandon(reason: string): Promise<void>
  done: Promise<void>
  stop(): void
}

/**
 * Why a handler gives a claimed job back, and what that costs it
 * (docs/plans/2026-10-12-run-liveness-and-ownership.md, D4):
 *
 * - `failure`: the handler failed; the attempt counts against the job's
 *   failure budget, and the last one dead-letters it.
 * - `release`: a planned hand-back (a drain, `abandon()`): free, with no
 *   counter of its own.
 * - `defer`: the job waits for something with a deadline — contention, a commit
 *   to verify, a receipt. It is claimable again after `retryAfterMs`, and
 *   `expiresAt` is the absolute instant (`queue_jobs.defer_expires_at`, set on
 *   the first deferral and never extended by later ones of the same reason)
 *   past which it dead-letters instead of waiting again. A producer derives it
 *   from a database-clock reading wherever it has one.
 *
 * The provider currently maps each kind onto the legacy `nack(claim, reason,
 * { retryAfterMs })` behaviour unchanged: `defer` is a delayed retry that adds
 * an attempt slot (its deadline is not enforced yet), and `failure` and
 * `release` are an immediate retry that spends one. The queue tranche gives
 * `release` and `defer` their own semantics; `attempt` stays the monotonic
 * claim fence throughout.
 */
export type QueueNackDisposition =
  | { kind: 'failure'; reason: string }
  | { kind: 'release'; reason: string }
  | { kind: 'defer'; reason: string; retryAfterMs: number; expiresAt: Date }

/** The legacy positional nack arguments a disposition stands for today. */
export const legacyNackArguments = (
  disposition: QueueNackDisposition,
): { reason: string; options: { retryAfterMs?: number } } =>
  disposition.kind === 'defer'
    ? { reason: disposition.reason, options: { retryAfterMs: disposition.retryAfterMs } }
    : { reason: disposition.reason, options: {} }

export interface QueueProvider {
  // Both settles take the claim, never a bare job id, and both report whether
  // the write applied. `false` says this worker no longer owns the row — swept,
  // dead-lettered, or re-claimed by another instance — exactly as `renewLock`
  // reports a renewal that matched no row. There is deliberately no unfenced
  // overload: a caller that cannot name the attempt it claimed is not entitled
  // to settle the job.
  acknowledge(claim: QueueJobClaim): Promise<boolean>
  // The second argument is a typed disposition (`QueueNackDisposition`), which
  // carries its own delay, or — until every caller states one — the legacy
  // reason string, with `options` beside it. `options` is read only with a
  // string.
  nack(
    claim: QueueJobClaim,
    disposition?: string | QueueNackDisposition,
    options?: { retryAfterMs?: number },
  ): Promise<boolean>
  subscribe(topic: string, handler: QueueHandler, options?: QueueSubscribeOptions): QueueSubscription
}

export type QueueSubscribeOptions = {
  // How many claimed jobs this subscription runs at once (default 1). Each job
  // keeps its own lock renewal, drain signal and single settle; the loop only
  // claims while a slot is free.
  concurrency?: number
  signal?: AbortSignal
}

export const LOCK_RENEWAL_FAILED_REASON = 'lock_renewal_failed'
export const LOCK_EXPIRED_AT_MAX_ATTEMPTS_REASON = 'lock_expired_at_max_attempts'
// `signal.reason` when the abort came from the drain starting rather than from
// a lost lock or an exhausted deadline. A handler that wants to tell "wind down
// and hand the work back" apart from "you no longer hold this row" reads it.
export const DRAIN_STARTED_REASON = 'worker_drain_started'

/** What a `QueueRetryAfterError` producer says about its wait, beside the delay. */
export type QueueRetryAfterOptions = ErrorOptions & {
  /**
   * The deadline past which the wait is no longer worth it
   * (`QueueNackDisposition`'s `expiresAt`). Optional until every producer
   * names its own; not enforced yet.
   */
  expiresAt?: Date
  /** The wait's stable reason, for the job's error and its dead-letter class. Defaults to the message. */
  reason?: string
}

/**
 * Ask the queue to make this claim visible again after a durable delay without
 * consuming its retry budget. The attempt number still advances, preserving
 * the settle fence; the provider adds one matching max-attempt slot instead of
 * decrementing the claim version and creating an ABA race.
 *
 * `reason` and `expiresAt` turn it into a `defer` disposition with a deadline
 * once the queue tranche enforces one; today they are carried, not acted on.
 */
export class QueueRetryAfterError extends Error {
  readonly delayMs: number
  readonly expiresAt: Date | null
  readonly reason: string

  constructor(message: string, delayMs: number, options?: QueueRetryAfterOptions) {
    const { expiresAt, reason, ...errorOptions } = options ?? {}
    super(message, errorOptions)
    this.name = 'QueueRetryAfterError'
    this.delayMs = delayMs
    this.expiresAt = expiresAt ?? null
    this.reason = reason ?? message
  }
}
