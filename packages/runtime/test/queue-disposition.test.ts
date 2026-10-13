import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { Pool } from 'pg'

import {
  deferExpiredMessage,
  PgQueueProvider,
  QueueRetryAfterError,
  type QueueJobClaim,
  type QueueNackDisposition,
} from '../src/queue.js'
import type { PgListener } from '../src/pg-listener.js'

// The nack dispositions (docs/plans/2026-10-12-run-liveness-and-ownership.md,
// D4), applied by `PgQueueProvider.nack` against Postgres: a failure spends an
// attempt, a release spends none, and a deferral spends none but carries a
// deadline that its later deferrals for the same reason cannot move.

const runIfDatabase = process.env['DATABASE_URL'] ? test : test.skip
const listener: PgListener = { subscribe: () => () => undefined, close: async () => undefined }

test('a retry-after error carries its reason and deadline, defaulting to the message and none', () => {
  const cause = new Error('underlying')
  const plain = new QueueRetryAfterError('wait for the holder', 2_000, { cause })
  assert.equal(plain.delayMs, 2_000)
  assert.equal(plain.reason, 'wait for the holder')
  assert.equal(plain.expiresAt, null)
  assert.equal(plain.cause, cause)
  assert.equal(plain.name, 'QueueRetryAfterError')

  const expiresAt = new Date('2026-10-12T12:00:00.000Z')
  const typed = new QueueRetryAfterError('wait', 500, { reason: 'commit_verification', expiresAt })
  assert.equal(typed.reason, 'commit_verification')
  assert.equal(typed.expiresAt, expiresAt)
  assert.equal(typed.cause, undefined)
  assert.equal(deferExpiredMessage('commit_verification'), 'defer_expired: commit_verification')
})

type JobRow = {
  attempt: number
  defer_expires_at: Date | null
  defer_reason: string | null
  due_in_future: boolean
  error_message: string | null
  max_attempts: number
  status: string
}

const withQueue = async (
  run: (queue: {
    pool: Pool
    provider: PgQueueProvider
    /** A job this worker holds at `attempt` of `maxAttempts`, as a claim would leave it. */
    held: (attempt: number, maxAttempts: number) => Promise<QueueJobClaim>
    /** Claim the job again, as the next worker would: the attempt advances. */
    reclaim: (claim: QueueJobClaim) => Promise<QueueJobClaim>
    read: (claim: QueueJobClaim) => Promise<JobRow>
  }) => Promise<void>,
): Promise<void> => {
  const pool = new Pool({ connectionString: process.env['DATABASE_URL'], max: 2 })
  const provider = new PgQueueProvider(pool, { listener })
  // A topic of its own, so every row here is this case's and nothing global is touched.
  const topic = `test.queue-disposition.${randomUUID()}`
  try {
    await run({
      pool,
      provider,
      held: async (attempt, maxAttempts) => {
        const id = randomUUID()
        await pool.query(
          `INSERT INTO queue_jobs (id, topic, payload, status, attempt, max_attempts, enqueued_at, locked_until)
           VALUES ($1, $2, '{}'::jsonb, 'processing', $3, $4, now(), now() + interval '5 minutes')`,
          [id, topic, attempt, maxAttempts],
        )
        return { attempt, id, topic }
      },
      reclaim: async (claim) => {
        const result = await pool.query<{ attempt: number }>(
          `UPDATE queue_jobs SET status = 'processing', attempt = attempt + 1,
             locked_until = now() + interval '5 minutes'
           WHERE id = $1 AND status = 'pending' RETURNING attempt`,
          [claim.id],
        )
        assert.equal(result.rowCount, 1, 'the job was not pending, so no worker could claim it')
        return { ...claim, attempt: result.rows[0]!.attempt }
      },
      read: async (claim) => (await pool.query<JobRow>(
        `SELECT status, attempt, max_attempts, error_message, defer_reason, defer_expires_at,
           enqueued_at > now() AS due_in_future
         FROM queue_jobs WHERE id = $1`,
        [claim.id],
      )).rows[0]!,
    })
  } finally {
    await pool.query('DELETE FROM queue_jobs WHERE topic = $1', [topic])
    await pool.end()
  }
}

const inMinutes = (minutes: number): Date => new Date(Date.now() + minutes * 60_000)

runIfDatabase('a failure spends an attempt and the last one dead-letters the job', async () => {
  await withQueue(async ({ held, provider, read }) => {
    const retried = await held(1, 3)
    assert.equal(await provider.nack(retried, { kind: 'failure', reason: 'boom' }), true)
    assert.deepEqual(
      (({ status, max_attempts, error_message, due_in_future }) =>
        ({ status, max_attempts, error_message, due_in_future }))(await read(retried)),
      { status: 'pending', max_attempts: 3, error_message: 'boom', due_in_future: false },
    )

    const last = await held(3, 3)
    assert.equal(await provider.nack(last, { kind: 'failure', reason: 'boom' }), true)
    assert.equal((await read(last)).status, 'dead')
  })
})

runIfDatabase('a release is free: due at once, a slot regained, alive at its last attempt', async () => {
  await withQueue(async ({ held, provider, read }) => {
    const last = await held(3, 3)
    assert.equal(await provider.nack(last, { kind: 'release', reason: 'worker_drain' }), true)
    const row = await read(last)
    assert.equal(row.status, 'pending', 'a drain dead-lettered a job at its last attempt')
    assert.equal(row.max_attempts, 4)
    assert.equal(row.due_in_future, false)
    assert.equal(row.error_message, 'worker_drain')
    assert.equal(row.defer_reason, null)
  })
})

runIfDatabase('repeated drains of one job never dead-letter it', async () => {
  await withQueue(async ({ held, provider, read, reclaim }) => {
    let claim = await held(1, 3)
    for (let drain = 0; drain < 6; drain += 1) {
      assert.equal(await provider.nack(claim, { kind: 'release', reason: 'worker_drain' }), true)
      claim = await reclaim(claim)
    }
    const row = await read(claim)
    assert.equal(row.status, 'processing')
    assert.equal(row.attempt, 7)
    // The gap between the attempt and the budget is what it was before the
    // first drain: six deploys cost the job nothing.
    assert.equal(row.max_attempts - row.attempt, 3 - 1)
  })
})

runIfDatabase('a deferral waits, regains its slot and records its wait', async () => {
  await withQueue(async ({ held, provider, read }) => {
    const claim = await held(1, 3)
    const expiresAt = inMinutes(10)
    assert.equal(await provider.nack(claim, {
      kind: 'defer', reason: 'commit_unverified', retryAfterMs: 60_000, expiresAt,
    }), true)
    const row = await read(claim)
    assert.equal(row.status, 'pending')
    assert.equal(row.due_in_future, true)
    assert.equal(row.max_attempts, 4)
    assert.equal(row.error_message, 'commit_unverified')
    assert.equal(row.defer_reason, 'commit_unverified')
    assert.equal(row.defer_expires_at?.getTime(), expiresAt.getTime())
  })
})

runIfDatabase('a later deferral for the same reason keeps the first deadline, even across a drain', async () => {
  await withQueue(async ({ held, provider, read, reclaim }) => {
    const first = inMinutes(10)
    let claim = await held(1, 3)
    const defer = (expiresAt: Date): QueueNackDisposition =>
      ({ kind: 'defer', reason: 'receipt', retryAfterMs: 0, expiresAt })
    assert.equal(await provider.nack(claim, defer(first)), true)
    claim = await reclaim(claim)
    // A drain and a failure between the two deferrals rewrite the error, not the wait.
    assert.equal(await provider.nack(claim, { kind: 'release', reason: 'worker_drain' }), true)
    claim = await reclaim(claim)
    assert.equal(await provider.nack(claim, { kind: 'failure', reason: 'transient' }), true)
    claim = await reclaim(claim)
    assert.equal(await provider.nack(claim, defer(inMinutes(60))), true)
    const row = await read(claim)
    assert.equal(row.status, 'pending')
    assert.equal(row.defer_expires_at?.getTime(), first.getTime(), 'a later deferral moved the deadline')
  })
})

runIfDatabase('a deferral for another reason starts a wait of its own', async () => {
  await withQueue(async ({ held, pool, provider, read, reclaim }) => {
    let claim = await held(1, 3)
    assert.equal(await provider.nack(claim,
      { kind: 'defer', reason: 'hand_back', retryAfterMs: 0, expiresAt: inMinutes(5) }), true)
    claim = await reclaim(claim)
    // The earlier wait's deadline has passed, which is no concern of a new wait.
    await pool.query("UPDATE queue_jobs SET defer_expires_at = now() - interval '1 second' WHERE id = $1",
      [claim.id])
    const second = inMinutes(30)
    assert.equal(await provider.nack(claim,
      { kind: 'defer', reason: 'commit_unverified', retryAfterMs: 0, expiresAt: second }), true)
    const row = await read(claim)
    assert.equal(row.status, 'pending', 'a new wait was held to an old wait\'s deadline')
    assert.equal(row.defer_reason, 'commit_unverified')
    assert.equal(row.defer_expires_at?.getTime(), second.getTime())
  })
})

runIfDatabase('a first deferral whose deadline has already passed dead-letters the job', async () => {
  await withQueue(async ({ held, provider, read }) => {
    const claim = await held(1, 3)
    assert.equal(await provider.nack(claim,
      { kind: 'defer', reason: 'ledger_unavailable', retryAfterMs: 5_000, expiresAt: inMinutes(-1) }), true)
    const row = await read(claim)
    assert.equal(row.status, 'dead')
    assert.equal(row.error_message, deferExpiredMessage('ledger_unavailable'))
  })
})

runIfDatabase('a deferral past its wait\'s deadline dead-letters the job with the typed class', async () => {
  await withQueue(async ({ held, pool, provider, read, reclaim }) => {
    let claim = await held(1, 3)
    assert.equal(await provider.nack(claim,
      { kind: 'defer', reason: 'receipt', retryAfterMs: 0, expiresAt: inMinutes(5) }), true)
    claim = await reclaim(claim)
    // The wait outlives its deadline on the database's clock.
    await pool.query("UPDATE queue_jobs SET defer_expires_at = now() - interval '1 second' WHERE id = $1",
      [claim.id])
    // However far out the producer now puts it, the same wait keeps its deadline.
    assert.equal(await provider.nack(claim,
      { kind: 'defer', reason: 'receipt', retryAfterMs: 1_000, expiresAt: inMinutes(60) }), true)
    const row = await read(claim)
    assert.equal(row.status, 'dead')
    assert.equal(row.error_message, deferExpiredMessage('receipt'))
    assert.equal(row.max_attempts, 4, 'an expired wait regained a slot')
    assert.equal(row.due_in_future, false)
  })
})

runIfDatabase('a deferral that names no deadline waits unbounded, as before', async () => {
  await withQueue(async ({ held, provider, read }) => {
    const claim = await held(3, 3)
    assert.equal(await provider.nack(claim,
      { kind: 'defer', reason: 'root_capacity', retryAfterMs: 1_000, expiresAt: null }), true)
    const row = await read(claim)
    assert.equal(row.status, 'pending')
    assert.equal(row.max_attempts, 4)
    assert.equal(row.defer_reason, 'root_capacity')
    assert.equal(row.defer_expires_at, null)
  })
})

runIfDatabase('a superseded claim settles no disposition', async () => {
  await withQueue(async ({ held, provider, read, reclaim }) => {
    const stale = await held(1, 3)
    assert.equal(await provider.nack(stale, { kind: 'release', reason: 'worker_drain' }), true)
    const current = await reclaim(stale)
    for (const disposition of [
      { kind: 'failure', reason: 'stale' },
      { kind: 'release', reason: 'stale' },
      { kind: 'defer', reason: 'stale', retryAfterMs: 0, expiresAt: inMinutes(-1) },
    ] satisfies QueueNackDisposition[]) {
      assert.equal(await provider.nack(stale, disposition), false)
    }
    const row = await read(current)
    assert.deepEqual([row.status, row.attempt, row.error_message], ['processing', 2, 'worker_drain'])
  })
})
