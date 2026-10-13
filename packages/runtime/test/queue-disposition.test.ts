import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { Pool } from 'pg'

import {
  legacyNackArguments,
  PgQueueProvider,
  QueueRetryAfterError,
  type QueueNackDisposition,
} from '../src/queue.js'
import type { PgListener } from '../src/pg-listener.js'

// The typed nack dispositions and `QueueRetryAfterError`'s reason and deadline
// (docs/plans/2026-10-12-run-liveness-and-ownership.md, D4) are contracts the
// queue tranche builds on. Until it does, each disposition must behave exactly
// like the legacy positional nack it stands for, which is what this pins.

const runIfDatabase = process.env['DATABASE_URL'] ? test : test.skip
const listener: PgListener = { subscribe: () => () => undefined, close: async () => undefined }

test('a disposition maps onto the legacy nack arguments it stands for today', () => {
  const expiresAt = new Date('2026-10-12T12:00:00.000Z')
  assert.deepEqual(legacyNackArguments({ kind: 'failure', reason: 'boom' }), { reason: 'boom', options: {} })
  assert.deepEqual(legacyNackArguments({ kind: 'release', reason: 'worker_drain' }),
    { reason: 'worker_drain', options: {} })
  assert.deepEqual(legacyNackArguments({ kind: 'defer', reason: 'receipt', retryAfterMs: 1_500, expiresAt }),
    { reason: 'receipt', options: { retryAfterMs: 1_500 } })
})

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
})

type JobRow = { enqueued_in_future: boolean; error_message: string | null; max_attempts: number; status: string }

const processingJob = async (pool: Pool): Promise<{ id: string; attempt: number; topic: string }> => {
  const id = randomUUID()
  const topic = `test.queue-disposition.${randomUUID()}`
  await pool.query(
    `INSERT INTO queue_jobs (id, topic, payload, status, attempt, max_attempts, enqueued_at, locked_until)
     VALUES ($1, $2, '{}'::jsonb, 'processing', 1, 3, now(), now() + interval '5 minutes')`,
    [id, topic],
  )
  return { id, attempt: 1, topic }
}

const readJob = async (pool: Pool, id: string): Promise<JobRow> =>
  (await pool.query<JobRow>(
    `SELECT status, max_attempts, error_message, enqueued_at > now() AS enqueued_in_future
     FROM queue_jobs WHERE id = $1`,
    [id],
  )).rows[0]!

runIfDatabase('each disposition settles a claim exactly as its legacy nack does', async () => {
  const pool = new Pool({ connectionString: process.env['DATABASE_URL'], max: 2 })
  const provider = new PgQueueProvider(pool, { listener })
  const ids: string[] = []
  try {
    const cases: Array<[QueueNackDisposition, Omit<JobRow, 'error_message'>]> = [
      [{ kind: 'failure', reason: 'failed' }, { enqueued_in_future: false, max_attempts: 3, status: 'pending' }],
      [{ kind: 'release', reason: 'drained' }, { enqueued_in_future: false, max_attempts: 3, status: 'pending' }],
      [{ kind: 'defer', reason: 'deferred', retryAfterMs: 60_000, expiresAt: new Date(Date.now() + 600_000) },
        { enqueued_in_future: true, max_attempts: 4, status: 'pending' }],
    ]
    for (const [disposition, expected] of cases) {
      const claim = await processingJob(pool)
      ids.push(claim.id)
      assert.equal(await provider.nack(claim, disposition), true)
      assert.deepEqual(await readJob(pool, claim.id), { ...expected, error_message: disposition.reason })
    }
    // The legacy positional form is unchanged beside it.
    const legacy = await processingJob(pool)
    ids.push(legacy.id)
    assert.equal(await provider.nack(legacy, 'legacy', { retryAfterMs: 60_000 }), true)
    assert.deepEqual(await readJob(pool, legacy.id),
      { enqueued_in_future: true, error_message: 'legacy', max_attempts: 4, status: 'pending' })
  } finally {
    await pool.query('DELETE FROM queue_jobs WHERE id = ANY($1::uuid[])', [ids])
    await pool.end()
  }
})
