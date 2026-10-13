import type { Pool } from 'pg'
import { QUEUE_NOTIFY_CHANNEL } from '@nessie/db'

import {
  deferExpiredMessage,
  LOCK_EXPIRED_AT_MAX_ATTEMPTS_REASON,
  type QueueHandler,
  type QueueJob,
  type QueueJobClaim,
  type QueueNackDisposition,
  type QueueProvider,
  type QueueSubscribeOptions,
  type QueueSubscription,
} from './queue-contract.js'
import type { PgListener } from './pg-listener.js'
import { logQueueError, startQueueSubscription } from './queue-subscription.js'

// The queue's vocabulary is `queue-contract.ts`; this file is the Postgres
// implementation of it, and re-exports it so `@nessie/runtime` still hands a
// consumer the whole queue from one module. The claim loop is
// `queue-subscription.ts`; the statements it drives are here.
export * from './queue-contract.js'

type RawQueueJobRow = {
  attempt: number
  enqueued_at: Date
  id: string
  max_attempts: number
  payload: unknown
  topic: string
}

const DEFAULT_LOCK_TTL_SECONDS = 5 * 60

// `nack`'s deferral arithmetic, over its parameters ($3 the disposition kind,
// $4 the reason, $6 the deadline this deferral names). Every reference reads
// the row as it stood before the statement, so the deferral that replaces a
// wait is never measured against the deadline it replaces.
//
// The deadline a deferral is held to: the open wait's own when it waits for
// the same reason, else the one it names (null for a producer that names none).
const DEFER_DEADLINE_SQL = `(CASE
  WHEN defer_reason = $4::text AND defer_expires_at IS NOT NULL THEN defer_expires_at
  ELSE $6::timestamptz
END)`
// A deferral at or past that deadline dead-letters. False rather than NULL for
// a wait with no deadline, so `NOT` of it reads "still waiting".
const DEFER_EXPIRED_SQL = `($3::text = 'defer' AND COALESCE(${DEFER_DEADLINE_SQL} <= now(), false))`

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

  return result.rowCount ?? 0
}

/**
 * The Postgres queue. Consumers do not poll: a subscription claims when
 * `nessie_queue` names its topic (every write that makes a job claimable
 * announces it — `enqueueQueueJob`, `notifyQueueTopic`, `nack`), when the
 * process listener reconnects, when the topic's earliest delayed job falls
 * due, and when `reconcile()` — the worker's minute-scale sweep — finds work a
 * lost notification left behind, including a job whose holder died with its
 * lock. The listener is the process's one `LISTEN` connection and is required.
 */
export class PgQueueProvider implements QueueProvider {
  // This provider's own subscriptions, by topic: what a notification, a
  // reconnect and the sweep wake. Per instance, created empty and filled as
  // the process subscribes; nothing here is shared across processes.
  private readonly wakers = new Map<string, Set<() => void>>()
  private unlisten: (() => void) | null = null

  constructor(
    private readonly pool: Pool,
    private readonly options: {
      listener: PgListener
      lockTtlSeconds?: number
    },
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
      `,
      [claim.id, claim.attempt],
    )

    return this.settled('acknowledge', claim, result.rowCount ?? 0)
  }

  // One statement applies every disposition (`QueueNackDisposition`), fenced on
  // the claim like every settle. A nack that puts the job back to `pending` announces its
  // topic in the same statement, so another process claims a job a drain
  // released at once, and a deferral re-arms every subscriber's due timer.
  async nack(claim: QueueJobClaim, disposition: QueueNackDisposition): Promise<boolean> {
    const defer = disposition.kind === 'defer' ? disposition : null
    const result = await this.pool.query<{ status: string }>(
      `
        UPDATE queue_jobs
        SET
          status = CASE
            WHEN $3 = 'failure' AND attempt >= max_attempts THEN 'dead'
            WHEN ${DEFER_EXPIRED_SQL} THEN 'dead'
            ELSE 'pending'
          END,
          max_attempts = CASE
            WHEN $3 = 'release' OR ($3 = 'defer' AND NOT ${DEFER_EXPIRED_SQL}) THEN max_attempts + 1
            ELSE max_attempts
          END,
          error_message = CASE WHEN ${DEFER_EXPIRED_SQL} THEN $7::text ELSE $4::text END,
          locked_until = NULL,
          enqueued_at = CASE
            WHEN $3 = 'defer' AND NOT ${DEFER_EXPIRED_SQL}
              THEN now() + ($5::float8 * interval '1 millisecond')
            ELSE enqueued_at
          END,
          defer_reason = CASE WHEN $3 = 'defer' THEN $4 ELSE defer_reason END,
          defer_expires_at = CASE WHEN $3 = 'defer' THEN ${DEFER_DEADLINE_SQL} ELSE defer_expires_at END
        WHERE id = $1
          AND attempt = $2
          AND status = 'processing'
        RETURNING status, pg_notify($8, topic)
      `,
      [
        claim.id,
        claim.attempt,
        disposition.kind,
        disposition.reason,
        defer ? Math.max(0, Math.trunc(defer.retryAfterMs)) : 0,
        defer?.expiresAt ?? null,
        deferExpiredMessage(disposition.reason),
        QUEUE_NOTIFY_CHANNEL,
      ],
    )

    const settled = result.rows[0]
    if (defer && settled?.status === 'dead') {
      logQueueError(
        `Queue job ${claim.id} on topic "${claim.topic}" was dead-lettered: its wait for `
        + `"${defer.reason}" reached its deadline.`,
      )
    }
    return this.settled('nack', claim, result.rowCount ?? 0)
  }

  // A settle that matched no row is a lost race, not a no-op: this worker was
  // superseded while it held the job, so what it just finished may duplicate
  // work another instance is running or has already finished. Report it with
  // both attempts — the one this worker claimed and the one the row carries now
  // — because that difference is the whole diagnosis.
  private async settled(
    settle: 'acknowledge' | 'nack',
    claim: QueueJobClaim,
    rowCount: number,
  ): Promise<boolean> {
    if (rowCount > 0) {
      return true
    }

    const observed = await this.pool
      .query<{ attempt: number; status: string }>(
        'SELECT attempt, status FROM queue_jobs WHERE id = $1',
        [claim.id],
      )
      .then((result) => result.rows[0])
      .catch(() => undefined)

    // Only a row that a successor now holds says anything about concurrent
    // execution. A row that is gone was swept or deleted, and saying "alongside
    // its successor" about it would name a worker that does not exist.
    const diagnosis = observed === undefined
      ? 'The row is gone — swept or deleted — so this settle had nothing to act on.'
      : `This worker lost the claim to attempt ${observed.attempt}, so it may have `
        + 'been running the job alongside its successor.'

    logQueueError(
      `Refused to ${settle} queue job ${claim.id} on topic "${claim.topic}": claimed attempt `
      + `${claim.attempt}, the row now carries attempt ${observed?.attempt ?? 'none'} `
      + `(${observed?.status ?? 'deleted'}). ${diagnosis}`,
    )

    return false
  }

  subscribe(topic: string, handler: QueueHandler, options: QueueSubscribeOptions = {}): QueueSubscription {
    return startQueueSubscription({
      concurrency: options.concurrency ?? 1,
      handler,
      lockTtlSeconds: this.options.lockTtlSeconds ?? DEFAULT_LOCK_TTL_SECONDS,
      register: (wake) => this.register(topic, wake),
      ...(options.signal ? { signal: options.signal } : {}),
      // Looked up on every call, so the statements stay this instance's own.
      statements: {
        acknowledge: (claim) => this.acknowledge(claim),
        claim: (claimTopic) => this.claimNextJob(claimTopic),
        nack: (claim, disposition) => this.nack(claim, disposition),
        nextDueInMs: (dueTopic) => this.nextDueInMs(dueTopic),
        renewLock: (claim, ttl) => this.renewLock(claim, ttl),
      },
      topic,
    })
  }

  /**
   * The reconciliation pass: wake every subscribed topic that holds a job a
   * claim could take now — due `pending`, or `processing` past its lock with
   * attempts left (a holder that died). Notifications are only lost while the
   * listener is down, and a reconnect already claims, so this finds work only
   * when something else went wrong; it runs at a minute's scale.
   */
  async reconcile(): Promise<void> {
    const topics = [...this.wakers.keys()]
    if (topics.length === 0) return
    const result = await this.pool.query<{ topic: string }>(
      `
        SELECT DISTINCT topic
        FROM queue_jobs
        WHERE topic = ANY($1::text[])
          AND (
            (status = 'pending' AND enqueued_at <= now())
            OR (
              status = 'processing'
              AND locked_until IS NOT NULL
              AND locked_until < now()
              AND attempt < max_attempts
            )
          )
      `,
      [topics],
    )
    for (const row of result.rows) this.wakeTopic(row.topic)
  }

  private register(topic: string, wake: () => void): () => void {
    this.unlisten ??= this.options.listener.subscribe(
      QUEUE_NOTIFY_CHANNEL,
      (notified) => this.wakeTopic(notified),
      { onReconnect: () => this.wakeAll() },
    )
    let wakes = this.wakers.get(topic)
    if (!wakes) {
      wakes = new Set()
      this.wakers.set(topic, wakes)
    }
    wakes.add(wake)
    return () => {
      const current = this.wakers.get(topic)
      current?.delete(wake)
      if (current?.size === 0) this.wakers.delete(topic)
      if (this.wakers.size === 0 && this.unlisten) {
        this.unlisten()
        this.unlisten = null
      }
    }
  }

  private wakeTopic(topic: string): void {
    for (const wake of this.wakers.get(topic) ?? []) wake()
  }

  private wakeAll(): void {
    for (const wakes of this.wakers.values()) {
      for (const wake of wakes) wake()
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
      `,
      [claim.id, claim.attempt, lockTtlSeconds],
    )

    // Zero rows means the row is no longer ours to renew — swept, dead-lettered
    // or re-claimed by another instance. That is a renewal failure, not a no-op.
    //
    // The attempt is half of that fence and not decoration: a re-claim leaves
    // the row `processing`, so a status-only fence let a superseded owner go on
    // renewing — extending its successor's lock, never learning it had lost the
    // race, and running the job to completion beside it. With the attempt in
    // the predicate the loser misses twice and is aborted mid-flight, which is
    // how this provider abandons in-flight work on a lost claim.
    return (result.rowCount ?? 0) > 0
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

  // Measured by the database clock, which is the clock `enqueued_at` and the
  // claim's `now()` share, so a worker whose clock runs ahead never spins on a
  // job it believes is due. A job due but skipped by the claim (another
  // transaction holds its row) is not a timer target; its holder's commit or
  // the reconciliation sweep wakes the topic.
  private async nextDueInMs(topic: string): Promise<number | null> {
    const result = await this.pool.query<{ in_ms: number | null }>(
      `
        SELECT ceil(extract(epoch FROM (min(enqueued_at) - now())) * 1000)::float8 AS in_ms
        FROM queue_jobs
        WHERE topic = $1
          AND status = 'pending'
          AND enqueued_at > now()
      `,
      [topic],
    )

    return result.rows[0]?.in_ms ?? null
  }
}
