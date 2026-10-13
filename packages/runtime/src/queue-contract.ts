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
  //   to completion and is acked exactly as before; one that stops and throws
  //   has its job released, which costs it no attempt (`QueueNackDisposition`).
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
 * Why a claimed job goes back, and what that costs it
 * (docs/plans/2026-10-12-run-liveness-and-ownership.md, D4). `attempt` is the
 * claim fence under all three and only ever grows; what differs is whether the
 * job's failure budget pays for the hand-back.
 *
 * - `failure`: the handler failed, or the claim was lost. The attempt counts
 *   against `max_attempts`, and the last one dead-letters the job. A worker
 *   that dies with its lock is a failure too, through the claim's expired-lock
 *   arm and `expireDeadQueueJobs`, without a nack.
 * - `release`: a planned hand-back — the worker is draining (`stop()`, or the
 *   subscription's own signal), or `abandon()` ran out its deadline. Free: the
 *   job gains back the `max_attempts` slot its claim spent, has no release
 *   counter, and is claimable again at once, so however many deploys catch a
 *   long run it is never dead-lettered for them.
 * - `defer`: the job waits for something with a deadline — a commit to verify,
 *   a stale claim to age out, an unreachable service. It gains a slot like a
 *   release, is claimable again after `retryAfterMs`, and records its wait in
 *   `queue_jobs.defer_reason` and `defer_expires_at`. The deadline is set by the
 *   first deferral for a reason and never moved by a later deferral for the
 *   same reason, so a wait that keeps renewing itself still ends; a deferral for
 *   a different reason starts a wait of its own. A deferral at or past its
 *   deadline dead-letters the job instead, with `error_message`
 *   `defer_expired: <reason>` (`deferExpiredMessage`).
 *
 * `max_attempts` grows by one for `release` and `defer` exactly as the delayed
 * retry of the previous release did, so old and new workers sharing
 * `queue_jobs` during a rollout agree on every row.
 */
export type QueueNackDisposition =
  | { kind: 'failure'; reason: string }
  | { kind: 'release'; reason: string }
  | {
    kind: 'defer'
    reason: string
    retryAfterMs: number
    /**
     * Absolute, derived from a database-clock reading where the producer has
     * one. Null only for a producer that has not named its deadline yet — the
     * root-budget contention wait in `worker/src/run/execute/root-budget-retry.ts`,
     * which the budget tranche owns — whose wait stays unbounded until it names
     * one; then this becomes `Date`.
     */
    expiresAt: Date | null
  }

/** The `error_message` class of a job dead-lettered because its wait outlived its deadline. */
export const DEFER_EXPIRED_REASON = 'defer_expired'

/** `error_message` of a job whose deferral for `reason` came at or past its deadline. */
export const deferExpiredMessage = (reason: string): string => `${DEFER_EXPIRED_REASON}: ${reason}`

export interface QueueProvider {
  // Both settles take the claim, never a bare job id, and both report whether
  // the write applied. `false` says this worker no longer owns the row — swept,
  // dead-lettered, or re-claimed by another instance — exactly as `renewLock`
  // reports a renewal that matched no row. There is deliberately no unfenced
  // overload: a caller that cannot name the attempt it claimed is not entitled
  // to settle the job.
  acknowledge(claim: QueueJobClaim): Promise<boolean>
  // Every nack names what the hand-back costs. There is no reason-only form: a
  // nack that does not say whether it failed, released or waits is how a drain
  // used to spend a failure attempt.
  nack(claim: QueueJobClaim, disposition: QueueNackDisposition): Promise<boolean>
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
   * (`QueueNackDisposition`'s `expiresAt`). Every producer names one except the
   * root-budget contention wait, which the budget tranche gives one; then this
   * becomes required.
   */
  expiresAt?: Date
  /**
   * The wait's stable reason: what `queue_jobs.defer_reason` and the job's
   * error record, and what decides whether a later deferral continues this
   * wait (same reason, same deadline) or starts another. Defaults to the
   * message, which a producer naming a deadline should not rely on — a message
   * carrying an id makes every deferral a new wait.
   */
  reason?: string
}

/**
 * Ask the queue to make this claim visible again after a durable delay without
 * consuming its retry budget: a `defer` disposition. The attempt number still
 * advances, preserving the settle fence; the provider adds one matching
 * max-attempt slot instead of decrementing the claim version and creating an
 * ABA race. Past `expiresAt` (kept from the first deferral for the same
 * `reason`) the job dead-letters instead of waiting again.
 *
 * It stays a deferral during a drain: the wait it names (a stale claim to age
 * out, say) is still owed whichever worker claims the job next.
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
