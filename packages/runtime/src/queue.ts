import { isExpectedNoiseError, safeStatusCode } from '@nessie/error-reporting'
import { captureNodeFault } from '@nessie/error-reporting/node'
import { setTimeout as delay } from 'node:timers/promises'
import type { Pool } from 'pg'

import { queueTopicTag } from './queue-topics.js'

import {
  DRAIN_STARTED_REASON,
  LOCK_EXPIRED_AT_MAX_ATTEMPTS_REASON,
  LOCK_RENEWAL_FAILED_REASON,
  QueueRetryAfterError,
  type QueueHandler,
  type QueueJob,
  type QueueJobClaim,
  type QueueProvider,
  type QueueSubscription,
} from './queue-contract.js'

// The queue's vocabulary is `queue-contract.ts`; this file is the Postgres
// implementation of it, and re-exports it so `@nessie/runtime` still hands a
// consumer the whole queue from one module.
export * from './queue-contract.js'

type RawQueueJobRow = {
  attempt: number
  enqueued_at: Date
  id: string
  max_attempts: number
  payload: unknown
  topic: string
}

type LockRenewalState = { lost: boolean; unavailable: boolean }

type InFlightJob = {
  claim: QueueJobClaim
  // Handler settlement and deadline requeue share one writer per fenced claim.
  claimSettle: () => boolean
  controller: AbortController
}

type SubscriptionState = { inFlight: InFlightJob | null }

const DEFAULT_LOCK_TTL_SECONDS = 5 * 60
const DEFAULT_POLL_INTERVAL_MS = 1_000
// Renew the lock at one third of its TTL so a handler that outlives the TTL
// (e.g. a long agentic run) keeps its claim and is never re-claimed and
// double-executed by another worker while still in flight.
const LOCK_RENEWAL_FRACTION = 3
// Two consecutive misses is one third of the TTL still unspent, so the handler
// is aborted while the lock it lost is (just) still nominally held, rather
// than after another worker has already been free to claim the row.
const MAX_CONSECUTIVE_LOCK_RENEWAL_FAILURES = 2

const isExpectedQueueError = (error: unknown): boolean => {
  const details = error as { statusCode?: unknown; status?: unknown } | null | undefined
  const statusCode = safeStatusCode(details?.statusCode) ?? safeStatusCode(details?.status)
  return isExpectedNoiseError(error, { statusCode })
}

const logQueueError = (message: string, error?: unknown): void => {
  if (error === undefined) {
    console.error(message)
    return
  }

  console.error(message, error)
}

const mapQueueJob = (row: RawQueueJobRow): QueueJob => ({
  attempt: row.attempt,
  enqueuedAt: row.enqueued_at.toISOString(),
  id: row.id,
  maxAttempts: row.max_attempts,
  payload: row.payload,
  topic: row.topic,
})

// Idempotent, set-based dead-lettering for the rows the claim's timeout arm now
// refuses: `processing`, past their lock, and already at `max_attempts`. Without
// it those rows sit `processing` forever once the claim stops re-taking them.
// Every worker may run it on its own interval — the UPDATE is a no-op for a row
// another instance already moved.
export const expireDeadQueueJobs = async (pool: Pool): Promise<number> => {
  const result = await pool.query(
    `
      UPDATE queue_jobs
      SET
        status = 'dead',
        error_message = $1,
        locked_until = NULL
      WHERE status = 'processing'
        AND locked_until IS NOT NULL
        AND locked_until < now()
        AND attempt >= max_attempts
    `,
    [LOCK_EXPIRED_AT_MAX_ATTEMPTS_REASON],
  )

  const expired = result.rowCount ?? 0
  if (expired > 0) {
    captureNodeFault(new Error('Queue claims expired at their attempt limit'), {
      component: 'runtime', phase: 'queue', faultCode: 'expired_claims_dead_lettered',
    })
  }
  return expired
}

export class PgQueueProvider implements QueueProvider {
  constructor(
    private readonly pool: Pool,
    private readonly options: {
      lockTtlSeconds?: number
    } = {},
  ) {}

  async acknowledge(claim: QueueJobClaim): Promise<boolean> {
    const result = await this.pool.query(
      `
        UPDATE queue_jobs
        SET
          status = 'done',
          completed_at = now(),
          locked_until = NULL
        WHERE id = $1
          AND attempt = $2
          AND status = 'processing'
          AND locked_until > now()
      `,
      [claim.id, claim.attempt],
    ).catch((error: unknown) => {
      captureNodeFault(error, { component: 'runtime', phase: 'queue', faultCode: 'ack_failed' })
      throw error
    })

    return this.settled('acknowledge', claim, result.rowCount ?? 0)
  }

  async nack(
    claim: QueueJobClaim,
    reason?: string,
    options: { retryAfterMs?: number; reportDeadLetter?: boolean; requeue?: boolean } = {},
  ): Promise<boolean> {
    const retryAfterMs = Math.max(0, Math.trunc(options.retryAfterMs ?? 0))
    const result = await this.pool.query<{ status: string }>(
      `
        UPDATE queue_jobs
        SET
          status = CASE
            WHEN $5::boolean THEN 'pending'
            WHEN attempt >= max_attempts THEN 'dead'
            ELSE 'pending'
          END,
          max_attempts = CASE
            WHEN $5::boolean THEN max_attempts + 1
            ELSE max_attempts
          END,
          error_message = $3,
          locked_until = NULL,
          enqueued_at = CASE
            WHEN $4::integer > 0
              THEN now() + ($4 * interval '1 millisecond')
            ELSE enqueued_at
          END
        WHERE id = $1
          AND attempt = $2
          AND status = 'processing'
          AND locked_until > now()
        RETURNING status
      `,
      [claim.id, claim.attempt, reason ?? null, retryAfterMs, options.requeue === true || retryAfterMs > 0],
    ).catch((error: unknown) => {
      captureNodeFault(error, { component: 'runtime', phase: 'queue', faultCode: 'nack_failed' })
      throw error
    })
    if (result.rows?.[0]?.status === 'dead' && options.reportDeadLetter !== false) {
      captureNodeFault(new Error('Queue job exhausted its attempts'), {
        component: 'runtime', phase: 'queue', faultCode: 'job_dead_lettered',
      })
    }

    return this.settled('nack', claim, result.rowCount ?? 0)
  }

  private async settled(
    settle: 'acknowledge' | 'nack',
    claim: QueueJobClaim,
    rowCount: number,
  ): Promise<boolean> {
    if (rowCount > 0) return true

    try {
      const result = await this.pool.query<{ attempt: number; status: string }>(
        'SELECT attempt, status FROM queue_jobs WHERE id = $1',
        [claim.id],
      )
      const observed = result.rows[0]
      logQueueError(
        'Refused to ' + settle + ' queue job: claimed attempt ' + claim.attempt
        + (observed ? ', observed attempt ' + observed.attempt + ' (' + observed.status + ')' : ', row deleted'),
      )
    } catch (error) {
      captureNodeFault(error, { component: 'runtime', phase: 'queue', faultCode: 'settlement_lookup_failed' })
      logQueueError('Could not look up queue job after a refused ' + settle, error)
    }
    return false
  }

  subscribe(
    topic: string,
    handler: QueueHandler,
    options: { pollIntervalMs?: number; signal?: AbortSignal } = {},
  ): QueueSubscription {
    const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
    const externalSignal = options.signal
    const topicTag = queueTopicTag(topic)
    const loopController = new AbortController()
    const state: SubscriptionState = { inFlight: null }

    const stop = (): void => {
      if (!loopController.signal.aborted) {
        loopController.abort()
      }
    }

    if (externalSignal?.aborted) {
      stop()
    } else {
      externalSignal?.addEventListener('abort', stop, { once: true })
    }

    const done = (async () => {
      let claimFailures = 0
      while (!loopController.signal.aborted) {
        let job: QueueJob | null = null
        try {
          job = await this.claimNextJob(topic)
          claimFailures = 0
        } catch (error) {
          claimFailures += 1
          if (claimFailures >= 3) {
            captureNodeFault(error, {
              component: 'runtime', phase: 'queue', faultCode: 'persistent_claim_failure', runKind: topicTag,
              fingerprint: ['runtime', 'queue', 'persistent_claim_failure', topicTag],
            })
          }
          logQueueError(`Queue subscription loop error for topic "${topic}"`, error)
          await delay(pollIntervalMs, undefined, { signal: loopController.signal })
            .catch(() => undefined)
          continue
        }

        if (!job) {
          await delay(pollIntervalMs, undefined, { signal: loopController.signal })
            .catch(() => undefined)
          continue
        }

        await this.runClaimedJob(job, handler, state, externalSignal, loopController.signal)
      }
    })().finally(() => externalSignal?.removeEventListener('abort', stop)).catch((error: unknown) => {
      captureNodeFault(error, {
        component: 'runtime', phase: 'queue', faultCode: 'poller_terminated', level: 'fatal', runKind: topicTag,
        fingerprint: ['runtime', 'queue', 'poller_terminated', topicTag],
      })
      logQueueError(`Queue subscription stopped unexpectedly for topic "${topic}"`, error)
      throw error
    })

    // Preserve rejection for supervision while allowing callers to attach later.
    void done.catch(() => undefined)
    return {
      abandon: async (reason: string): Promise<void> => {
        stop()
        const entry = state.inFlight
        if (!entry) {
          return
        }

        entry.controller.abort(new Error(reason))
        if (!entry.claimSettle()) return
        await this.nack(entry.claim, reason, { reportDeadLetter: false, requeue: true })
      },
      done,
      stop,
    }
  }

  private async runClaimedJob(
    job: QueueJob,
    handler: QueueHandler,
    state: SubscriptionState,
    externalSignal: AbortSignal | undefined,
    drainSignal: AbortSignal,
  ): Promise<void> {
    const controller = new AbortController()
    const forwardAbort = (): void => {
      controller.abort(externalSignal?.reason)
    }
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
        if (settleClaimed) {
          return false
        }

        settleClaimed = true
        return true
      },
      controller,
    }
    state.inFlight = entry
    const renewal: LockRenewalState = { lost: false, unavailable: false }

    let outcome:
      | { kind: 'acknowledge' }
      | { kind: 'requeue'; retryAfterMs?: number }
      | { kind: 'lost' }
      | { kind: 'nack'; reason: string; retryAfterMs?: number; reportDeadLetter: boolean }
    try {
      controller.signal.throwIfAborted()
      await this.withLockRenewal(job, { controller, state: renewal }, () =>
        handler(job, { signal: controller.signal }),
      )

      outcome = { kind: renewal.lost ? 'lost' : renewal.unavailable ? 'requeue' : 'acknowledge' }
    } catch (error) {
      const retryAfterMs = error instanceof QueueRetryAfterError ? error.delayMs : undefined
      outcome = renewal.lost ? { kind: 'lost' } : (drainSignal.aborted || renewal.unavailable) ? {
        kind: 'requeue',
        retryAfterMs,
      } : {
        kind: 'nack',
        reportDeadLetter: !controller.signal.aborted && !isExpectedQueueError(error),
        reason: error instanceof Error ? error.message : 'Unknown queue failure',
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      }
    }

    try {
      if (outcome.kind === 'lost' || !entry.claimSettle()) {
        return
      }

      if (outcome.kind === 'acknowledge') {
        await this.acknowledge(job)
      } else if (outcome.kind === 'requeue') {
        const reason = renewal.unavailable ? LOCK_RENEWAL_FAILED_REASON : DRAIN_STARTED_REASON
        await this.nack(job, reason, { requeue: true, retryAfterMs: outcome.retryAfterMs })
      } else {
        await this.nack(
          job,
          outcome.reason,
          {
            reportDeadLetter: outcome.reportDeadLetter,
            ...(outcome.retryAfterMs === undefined ? {} : { retryAfterMs: outcome.retryAfterMs }),
          },
        )
      }
    } catch (error) {
      logQueueError(`Failed to settle queue job ${job.id}`, error)
      if (drainSignal.aborted) throw error
    } finally {
      externalSignal?.removeEventListener('abort', forwardAbort)
      drainSignal.removeEventListener('abort', forwardDrain)
      state.inFlight = null
    }
  }

  private async renewLock(claim: QueueJobClaim, lockTtlSeconds: number): Promise<boolean> {
    const result = await this.pool.query(
      `
        UPDATE queue_jobs
        SET locked_until = now() + make_interval(secs => $3)
        WHERE id = $1
          AND attempt = $2
          AND status = 'processing'
          AND locked_until > now()
      `,
      [claim.id, claim.attempt, lockTtlSeconds],
    )

    return (result.rowCount ?? 0) > 0
  }

  private async withLockRenewal(
    claim: QueueJobClaim,
    lock: { controller: AbortController; state: LockRenewalState },
    run: () => Promise<void>,
  ): Promise<void> {
    const lockTtlSeconds = this.options.lockTtlSeconds ?? DEFAULT_LOCK_TTL_SECONDS
    const renewalIntervalMs = Math.max(
      1_000,
      Math.floor((lockTtlSeconds * 1000) / LOCK_RENEWAL_FRACTION),
    )
    let consecutiveFailures = 0
    let renewing = false
    const timer = setInterval(() => {
      if (renewing || lock.state.lost || lock.state.unavailable) {
        return
      }

      renewing = true
      void this.renewLock(claim, lockTtlSeconds)
        .then((renewed) => {
          if (renewed) {
            consecutiveFailures = 0
            return
          }

          lock.state.lost = true
          clearInterval(timer)
          lock.controller.abort(new Error(LOCK_RENEWAL_FAILED_REASON))
        })
        .catch((error) => {
          consecutiveFailures += 1
          logQueueError(
            `Failed to renew lock for queue job ${claim.id} (${consecutiveFailures} consecutive)`,
            error,
          )
        })
        .finally(() => {
          renewing = false
          if (lock.state.lost || consecutiveFailures < MAX_CONSECUTIVE_LOCK_RENEWAL_FAILURES) {
            return
          }

          lock.state.unavailable = true
          captureNodeFault(new Error('Queue job lock renewal repeatedly failed'), {
            component: 'runtime', phase: 'queue', faultCode: 'lock_renewal_lost',
          })
          clearInterval(timer)
          logQueueError(
            `Lost the lock on queue job ${claim.id} after ${consecutiveFailures} consecutive `
            + 'renewal failures; aborting the handler',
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

  private async claimNextJob(topic: string): Promise<QueueJob | null> {
    const lockTtlSeconds = this.options.lockTtlSeconds ?? DEFAULT_LOCK_TTL_SECONDS
    const result = await this.pool.query<RawQueueJobRow>(
      `
        UPDATE queue_jobs
        SET
          status = 'processing',
          attempt = attempt + 1,
          locked_until = now() + make_interval(secs => $2),
          started_at = now()
        WHERE id = (
          SELECT id
          FROM queue_jobs
          WHERE topic = $1
            AND (
              (status = 'pending' AND enqueued_at <= now())
              OR (
                status = 'processing'
                AND locked_until IS NOT NULL
                AND locked_until < now()
                AND attempt < max_attempts
              )
            )
          ORDER BY enqueued_at
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        RETURNING id, topic, payload, attempt, max_attempts, enqueued_at
      `,
      [topic, lockTtlSeconds],
    )

    return result.rows[0] ? mapQueueJob(result.rows[0]) : null
  }
}
