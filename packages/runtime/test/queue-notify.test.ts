import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import { PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { Pool, type QueryResult } from 'pg'

import { createPgListener, type PgListener } from '../src/pg-listener.js'
import { PgQueueProvider, type QueueSubscription } from '../src/queue.js'

// The queue against a real database and a real LISTEN connection: a job is
// claimed because it was announced, not because a loop came round. Every case
// owns its topic, so nothing here claims another suite's rows.

const runIfDatabase = process.env['DATABASE_URL'] ? test : test.skip
const uniqueTopic = (): string => `test.queue-notify.${randomUUID()}`

const deferred = <T = void>(): { promise: Promise<T>; resolve: (value: T) => void } => {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((settle) => { resolve = settle })
  return { promise, resolve }
}

// Resolves once the listener's LISTEN on the queue channel is live, so the
// case measures the wake-up rather than the connection's first handshake.
const listening = (listener: PgListener): Promise<void> => {
  const ready = deferred()
  listener.subscribe('nessie_queue', () => undefined, { onReconnect: () => ready.resolve() })
  return ready.promise
}

const insertJob = async (
  pool: Pool,
  topic: string,
  options: { announce: boolean; dueInMs?: number },
): Promise<string> => {
  const id = randomUUID()
  await pool.query(
    `
      WITH inserted AS (
        INSERT INTO queue_jobs (id, topic, payload, status, attempt, max_attempts, enqueued_at)
        VALUES ($1, $2, '{}'::jsonb, 'pending', 0, 5, now() + make_interval(secs => $3::float8 / 1000))
        RETURNING topic
      )
      SELECT CASE WHEN $4 THEN pg_notify('nessie_queue', topic)::text END FROM inserted
    `,
    [id, topic, options.dueInMs ?? 0, options.announce],
  )
  return id
}

const withQueue = async (
  run: (input: { pool: Pool; listener: PgListener; topic: string }) => Promise<void>,
): Promise<void> => {
  const pool = new Pool({ connectionString: process.env['DATABASE_URL'], max: 4 })
  const listener = createPgListener(process.env['DATABASE_URL']!)
  const topic = uniqueTopic()
  try {
    await run({ listener, pool, topic })
  } finally {
    await pool.query('DELETE FROM queue_jobs WHERE topic = $1', [topic])
    await listener.close()
    await pool.end()
  }
}

runIfDatabase('an announced job is claimed at once, with nothing polling', async () => {
  await withQueue(async ({ listener, pool, topic }) => {
    const provider = new PgQueueProvider(pool, { listener })
    const ready = listening(listener)
    const claimedAt = deferred<number>()
    const subscription = provider.subscribe(topic, async () => { claimedAt.resolve(performance.now()) })
    try {
      await ready
      // Long enough that a one-second poll would have come round, had there been one.
      await delay(300)
      await insertJob(pool, topic, { announce: true })
      const committedAt = performance.now()
      const latency = (await Promise.race([claimedAt.promise, delay(5_000).then(() => Infinity)])) - committedAt
      assert.ok(latency < 100, `the claim landed ${Math.round(latency)} ms after the notification`)
    } finally {
      subscription.stop()
      await subscription.done
    }
  })
})

runIfDatabase('an unannounced job waits for the reconciliation pass, which finds it', { timeout: 10_000 }, async (t) => {
  await withQueue(async ({ listener, pool, topic }) => {
    const provider = new PgQueueProvider(pool, { listener })
    await listening(listener)
    // LISTEN readiness and the initial claim are separate asynchronous reads.
    // Subscribe after the handshake so no reconnect wake overlaps startup,
    // then observe the real empty claim before inserting unannounced work.
    const emptyStartupClaim = deferred()
    const query = pool.query.bind(pool)
    t.mock.method(pool, 'query', async (...args: unknown[]) => {
      const result = await Reflect.apply(query, pool, args) as QueryResult
      const parameters = args[1]
      if (result.command === 'UPDATE' && result.rows.length === 0
        && Array.isArray(parameters) && parameters[0] === topic) emptyStartupClaim.resolve()
      return result
    })
    const claimed = deferred<string>()
    const subscription = provider.subscribe(topic, async (job) => { claimed.resolve(job.id) })
    try {
      await emptyStartupClaim.promise
      const id = await insertJob(pool, topic, { announce: false })
      const early = await Promise.race([claimed.promise, delay(1_500).then(() => null)])
      assert.equal(early, null, 'a job nobody announced was claimed without the reconciliation pass')
      await provider.reconcile()
      assert.equal(await Promise.race([claimed.promise, delay(2_000).then(() => null)]), id)
    } finally {
      subscription.stop()
      await subscription.done
    }
  })
})

runIfDatabase('a delayed job is claimed when it falls due, not before and not a poll later', async () => {
  await withQueue(async ({ listener, pool, topic }) => {
    const provider = new PgQueueProvider(pool, { listener })
    const ready = listening(listener)
    const claimedAt = deferred<number>()
    const subscription = provider.subscribe(topic, async () => { claimedAt.resolve(performance.now()) })
    try {
      await ready
      const announcedAt = performance.now()
      await insertJob(pool, topic, { announce: true, dueInMs: 600 })
      const after = (await Promise.race([claimedAt.promise, delay(5_000).then(() => Infinity)])) - announcedAt
      assert.ok(after >= 550, `claimed ${Math.round(after)} ms after the insert, before it was due`)
      assert.ok(after < 900, `claimed ${Math.round(after)} ms after the insert; the due timer did not fire`)
    } finally {
      subscription.stop()
      await subscription.done
    }
  })
})

runIfDatabase('a job one process releases is claimed by another at once', async () => {
  await withQueue(async ({ listener, pool, topic }) => {
    const otherListener = createPgListener(process.env['DATABASE_URL']!)
    const first = new PgQueueProvider(pool, { listener })
    const second = new PgQueueProvider(pool, { listener: otherListener })
    const ready = Promise.all([listening(listener), listening(otherListener)])
    const heldByFirst = deferred()
    const releaseFirst = deferred()
    const takenAt = deferred<number>()
    let firstSubscription: QueueSubscription | undefined
    let secondSubscription: QueueSubscription | undefined
    try {
      await ready
      firstSubscription = first.subscribe(topic, async () => {
        heldByFirst.resolve()
        await releaseFirst.promise
        firstSubscription?.stop()
        throw new Error('handing the job back')
      })
      await insertJob(pool, topic, { announce: true })
      await heldByFirst.promise
      // The second process is idle by now: its start-up claim found the job held.
      secondSubscription = second.subscribe(topic, async () => { takenAt.resolve(performance.now()) })
      await delay(300)
      releaseFirst.resolve()
      await firstSubscription.done
      const releasedAt = performance.now()
      const latency = (await Promise.race([takenAt.promise, delay(5_000).then(() => Infinity)])) - releasedAt
      assert.ok(latency < 100, `the released job was taken ${Math.round(latency)} ms after the nack`)
    } finally {
      releaseFirst.resolve()
      firstSubscription?.stop()
      secondSubscription?.stop()
      await firstSubscription?.done
      await secondSubscription?.done
      await otherListener.close()
    }
  })
})

runIfDatabase('the enqueue door announces its topic when the transaction commits, and only then', async () => {
  await withQueue(async ({ listener, pool, topic }) => {
    const prisma = new PrismaClient()
    const heard: number[] = []
    listener.subscribe('nessie_queue', (payload) => { if (payload === topic) heard.push(performance.now()) })
    try {
      await listening(listener)
      await prisma.$transaction(async (tx) => {
        assert.equal(await enqueueQueueJob(tx, { payload: {}, topic, idempotencyKey: `notify:${topic}` }), true)
        assert.equal(await enqueueQueueJob(tx, { payload: {}, topic, idempotencyKey: `notify:${topic}` }), false,
          'a taken idempotency key still reports that nothing was added')
        await delay(200)
        assert.equal(heard.length, 0, 'a listener heard about a job it could not yet read')
      })
      const deadline = Date.now() + 2_000
      while (heard.length === 0 && Date.now() < deadline) await delay(5)
      assert.equal(heard.length, 1, 'the committed job was announced exactly once')
    } finally {
      await prisma.$disconnect()
    }
  })
})
