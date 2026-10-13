import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { Pool } from 'pg'

import { PgQueueProvider, QueueRetryAfterError, type QueueHandler } from '../src/queue.js'
import type { PgListener } from '../src/pg-listener.js'

// What a subscription writes when a handler gives its job back
// (docs/plans/2026-10-12-run-liveness-and-ownership.md, D4 and R4): a job the
// drain winds down is released and costs no attempt; a retry-after error is a
// deferral whether or not the drain began; anything thrown outside a drain is a
// failure. Every job here sits at its last attempt, so a hand-back that spent
// one would dead-letter it, which is the bug a deploy used to cause.

const runIfDatabase = process.env['DATABASE_URL'] ? test : test.skip
const listener: PgListener = { subscribe: () => () => undefined, close: async () => undefined }

type JobRow = {
  attempt: number
  defer_reason: string | null
  due_in_future: boolean
  error_message: string | null
  max_attempts: number
  status: string
}

const deferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((innerResolve) => { resolve = innerResolve })
  return { promise, resolve }
}

const untilAborted = (signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  if (signal.aborted) resolve()
  else signal.addEventListener('abort', () => resolve(), { once: true })
})

/** One job with a single attempt, claimed by a fresh subscription running `handler`. */
const withLastAttemptJob = async (
  run: (job: {
    pool: Pool
    read: () => Promise<JobRow>
    subscribe: (handler: QueueHandler) => ReturnType<PgQueueProvider['subscribe']>
  }) => Promise<void>,
): Promise<void> => {
  const pool = new Pool({ connectionString: process.env['DATABASE_URL'], max: 4 })
  const provider = new PgQueueProvider(pool, { listener })
  const topic = `test.queue-drain-release.${randomUUID()}`
  const id = randomUUID()
  await pool.query(
    `INSERT INTO queue_jobs (id, topic, payload, status, attempt, max_attempts, enqueued_at)
     VALUES ($1, $2, '{}'::jsonb, 'pending', 0, 1, now())`,
    [id, topic],
  )
  try {
    await run({
      pool,
      read: async () => (await pool.query<JobRow>(
        `SELECT status, attempt, max_attempts, error_message, defer_reason, enqueued_at > now() AS due_in_future
         FROM queue_jobs WHERE id = $1`,
        [id],
      )).rows[0]!,
      subscribe: (handler) => provider.subscribe(topic, handler),
    })
  } finally {
    await pool.query('DELETE FROM queue_jobs WHERE topic = $1', [topic])
    await pool.end()
  }
}

runIfDatabase('a handler that winds down for the drain has its job released, not failed', async () => {
  await withLastAttemptJob(async ({ read, subscribe }) => {
    const claimed = deferred()
    const subscription = subscribe(async (_job, { signal }) => {
      claimed.resolve()
      await untilAborted(signal)
      throw new Error('worker_drain')
    })
    await claimed.promise
    subscription.stop()
    await subscription.done
    const row = await read()
    assert.equal(row.status, 'pending', 'the drain dead-lettered a job at its last attempt')
    assert.deepEqual([row.attempt, row.max_attempts, row.due_in_future], [1, 2, false])
    assert.equal(row.error_message, 'worker_drain')
  })
})

runIfDatabase('a job abandoned at the drain deadline is released, not failed', async () => {
  await withLastAttemptJob(async ({ read, subscribe }) => {
    const claimed = deferred()
    const finish = deferred()
    // Ignores the drain: only the deadline's `abandon()` takes the job away.
    const subscription = subscribe(async () => {
      claimed.resolve()
      await finish.promise
    })
    try {
      await claimed.promise
      await subscription.abandon('worker_drain_timeout')
      const row = await read()
      assert.equal(row.status, 'pending', 'the deadline dead-lettered a job at its last attempt')
      assert.deepEqual([row.max_attempts, row.error_message], [2, 'worker_drain_timeout'])
    } finally {
      finish.resolve()
      await subscription.done
    }
  })
})

runIfDatabase('a retry-after error thrown during the drain is still a deferral', async () => {
  await withLastAttemptJob(async ({ read, subscribe }) => {
    const claimed = deferred()
    const subscription = subscribe(async (_job, { signal }) => {
      claimed.resolve()
      await untilAborted(signal)
      throw new QueueRetryAfterError('the claim must age out first', 60_000,
        { reason: 'run_hand_back_failed', expiresAt: new Date(Date.now() + 600_000) })
    })
    await claimed.promise
    subscription.stop()
    await subscription.done
    const row = await read()
    assert.equal(row.status, 'pending')
    assert.equal(row.due_in_future, true, 'a drain released a job whose wait was still owed')
    assert.equal(row.defer_reason, 'run_hand_back_failed')
  })
})

runIfDatabase('a handler that throws outside a drain spends its attempt', async () => {
  await withLastAttemptJob(async ({ read, subscribe }) => {
    const handled = deferred()
    const subscription = subscribe(async () => {
      handled.resolve()
      throw new Error('boom')
    })
    await handled.promise
    // Stopped only after the failure is decided, so it is no drain's.
    for (let turn = 0; turn < 50 && (await read()).status === 'processing'; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    subscription.stop()
    await subscription.done
    const row = await read()
    assert.deepEqual([row.status, row.max_attempts, row.error_message], ['dead', 1, 'boom'])
  })
})
