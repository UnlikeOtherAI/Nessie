import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'

import type { PgListener, PgListenerSubscribeOptions } from '../src/pg-listener.js'
import { DRAIN_STARTED_REASON, PgQueueProvider, type QueueJob } from '../src/queue.js'

// The claim loop with the database and the listener faked: what makes it
// claim, and that nothing else does. The statements are recognised by what
// they do, so a reworded query still lands in the right bucket.

type FakeListener = PgListener & {
  notify(channel: string, payload: string): void
  reconnect(): void
}

const fakeListener = (): FakeListener => {
  const subscribers = new Map<string, Set<{ handler: (payload: string) => void } & PgListenerSubscribeOptions>>()
  return {
    subscribe(channel, handler, options = {}) {
      const entry = { handler, ...options }
      const set = subscribers.get(channel) ?? new Set()
      set.add(entry)
      subscribers.set(channel, set)
      return () => { set.delete(entry) }
    },
    async close() { subscribers.clear() },
    notify(channel, payload) {
      for (const entry of subscribers.get(channel) ?? []) entry.handler(payload)
    },
    reconnect() {
      for (const set of subscribers.values()) for (const entry of set) entry.onReconnect?.()
    },
  }
}

type FakeQueue = {
  pool: Pool
  claims: () => number
  pending: QueueJob[]
  settled: Array<{ id: string; kind: 'acknowledge' | 'nack' }>
}

const fakeQueue = (): FakeQueue => {
  const pending: QueueJob[] = []
  const settled: FakeQueue['settled'] = []
  let claims = 0
  const pool = {
    query: async (text: string, values: unknown[] = []) => {
      if (text.includes("status = 'processing',")) {
        claims += 1
        const job = pending.shift()
        return { rowCount: job ? 1 : 0, rows: job ? [{
          attempt: job.attempt, enqueued_at: new Date(job.enqueuedAt), id: job.id,
          max_attempts: job.maxAttempts, payload: job.payload, topic: job.topic,
        }] : [] }
      }
      if (text.includes('AS in_ms')) return { rowCount: 1, rows: [{ in_ms: null }] }
      if (text.includes("status = 'done'")) {
        settled.push({ id: String(values[0]), kind: 'acknowledge' })
        return { rowCount: 1, rows: [] }
      }
      if (text.includes('pg_notify')) {
        settled.push({ id: String(values[0]), kind: 'nack' })
        return { rowCount: 1, rows: [] }
      }
      return { rowCount: 1, rows: [] }
    },
  } as unknown as Pool
  return { claims: () => claims, pending, pool, settled }
}

const job = (topic: string, id: string): QueueJob => ({
  attempt: 1, enqueuedAt: new Date().toISOString(), id, maxAttempts: 3, payload: {}, topic,
})

// Real macrotask turns, so every promise the loop chained has run.
const settle = async (turns = 5): Promise<void> => {
  for (let turn = 0; turn < turns; turn += 1) await new Promise((resolve) => setImmediate(resolve))
}

test('an idle subscription claims nothing until it is told to', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  const listener = fakeListener()
  const queue = fakeQueue()
  const provider = new PgQueueProvider(queue.pool, { listener })
  const subscription = provider.subscribe('topic.a', async () => undefined)
  try {
    await settle()
    assert.equal(queue.claims(), 1, 'one claim at start, for whatever was left before the process came up')

    t.mock.timers.tick(10_000)
    await settle()
    assert.equal(queue.claims(), 1, 'ten seconds with no notification and no reconnect claimed again')

    listener.notify('nessie_queue', 'topic.other')
    await settle()
    assert.equal(queue.claims(), 1, 'another topic woke this subscription')

    listener.notify('nessie_queue', 'topic.a')
    await settle()
    assert.equal(queue.claims(), 2, 'the notification for this topic did not claim')

    listener.reconnect()
    await settle()
    assert.equal(queue.claims(), 3, 'a reconnect must claim exactly once')
  } finally {
    subscription.stop()
    await subscription.done
  }
})

test('a burst drains: a claim that finds a job claims again until the topic is empty', async () => {
  const listener = fakeListener()
  const queue = fakeQueue()
  const provider = new PgQueueProvider(queue.pool, { listener })
  const handled: string[] = []
  const subscription = provider.subscribe('topic.b', async (claimed) => { handled.push(claimed.id) })
  try {
    await settle()
    queue.pending.push(job('topic.b', 'one'), job('topic.b', 'two'), job('topic.b', 'three'))
    listener.notify('nessie_queue', 'topic.b')
    await settle(20)
    assert.deepEqual(handled, ['one', 'two', 'three'])
    assert.equal(queue.claims(), 5, 'start, three jobs, and the empty claim that ends the burst')
  } finally {
    subscription.stop()
    await subscription.done
  }
})

test('one subscription holds up to `concurrency` jobs, and the drain reaches each of them', async () => {
  const listener = fakeListener()
  const queue = fakeQueue()
  const provider = new PgQueueProvider(queue.pool, { listener })
  const lanes = 4
  for (let index = 0; index < lanes + 1; index += 1) queue.pending.push(job('topic.c', `job-${index}`))
  const signals: AbortSignal[] = []
  let release: () => void = () => undefined
  const released = new Promise<void>((resolve) => { release = resolve })
  const subscription = provider.subscribe('topic.c', async (_claimed, { signal }) => {
    signals.push(signal)
    await released
  }, { concurrency: lanes })
  await settle(20)
  assert.equal(signals.length, lanes, `${signals.length} of ${lanes} jobs were running at once`)
  assert.equal(queue.pending.length, 1, 'a job beyond the limit was claimed')

  subscription.stop()
  assert.ok(signals.every((signal) => signal.aborted && (signal.reason as Error).message === DRAIN_STARTED_REASON),
    'every held job hears the drain at once')
  release()
  await subscription.done
  assert.deepEqual(queue.settled.map((entry) => entry.kind), Array.from({ length: lanes }, () => 'acknowledge'))
  assert.equal(queue.pending.length, 1, 'the drain took the job left waiting')
})

test('a full subscription claims as soon as a slot frees', async () => {
  const listener = fakeListener()
  const queue = fakeQueue()
  const provider = new PgQueueProvider(queue.pool, { listener })
  queue.pending.push(job('topic.d', 'first'), job('topic.d', 'second'))
  const releases = new Map<string, () => void>()
  const started: string[] = []
  const subscription = provider.subscribe('topic.d', async (claimed) => {
    started.push(claimed.id)
    await new Promise<void>((resolve) => releases.set(claimed.id, resolve))
  })
  try {
    await settle(10)
    assert.deepEqual(started, ['first'])
    releases.get('first')?.()
    await settle(10)
    assert.deepEqual(started, ['first', 'second'], 'the waiting job was left for a notification')
  } finally {
    for (const resolve of releases.values()) resolve()
    subscription.stop()
    await subscription.done
  }
})

test('abandon releases every held job once', async () => {
  const listener = fakeListener()
  const queue = fakeQueue()
  const provider = new PgQueueProvider(queue.pool, { listener })
  queue.pending.push(job('topic.e', 'a'), job('topic.e', 'b'))
  let release: () => void = () => undefined
  const released = new Promise<void>((resolve) => { release = resolve })
  const subscription = provider.subscribe('topic.e', async () => { await released }, { concurrency: 2 })
  await settle(10)
  await subscription.abandon('worker_drain_timeout')
  release()
  await subscription.done
  assert.deepEqual(queue.settled.map((entry) => `${entry.kind}:${entry.id}`).sort(), ['nack:a', 'nack:b'])
})
