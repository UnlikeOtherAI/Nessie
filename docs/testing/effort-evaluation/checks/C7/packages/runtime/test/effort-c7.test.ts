import assert from 'node:assert/strict'
import test from 'node:test'
import { PgQueueProvider, QueueRetryAfterError } from '../src/queue.js'
import { startQueueSubscription } from '../src/queue-subscription.js'

type Nack = { attempt: number; disposition: unknown; options: unknown }
const claimed = { attempt: 3, maxAttempts: 3, id: 'job-1', topic: 'topic', payload: {}, enqueuedAt: new Date().toISOString() }

const subscribe = (handler: Parameters<typeof startQueueSubscription>[0]['handler'], onNack = () => undefined as void) => {
  const nacks: Nack[] = []
  let given = false
  let acknowledged = 0
  const subscription = startQueueSubscription({
    concurrency: 1, handler, lockTtlSeconds: 300, register: () => () => undefined, topic: 'topic',
    statements: {
      acknowledge: async () => { acknowledged += 1; return true },
      claim: async () => { if (given) return null; given = true; return claimed },
      nack: async (claim: { attempt: number }, disposition?: unknown, options?: unknown) => {
        onNack()
        nacks.push({ attempt: claim.attempt, disposition, options })
        return true
      },
      nextDueInMs: async () => null,
      renewLock: async () => true,
    } as never,
  })
  return { subscription, nacks, acknowledged: () => acknowledged }
}
const kindOf = (nack: Nack | undefined) => {
  const value = nack?.disposition
  if (typeof value === 'object' && value) return (value as { kind: string }).kind
  const delay = (nack?.options as { retryAfterMs?: number } | undefined)?.retryAfterMs
  return delay ? 'defer' : 'failure'
}
const reasonOf = (nack: Nack | undefined) => typeof nack?.disposition === 'object'
  ? (nack.disposition as { reason: string }).reason : nack?.disposition
const aborted = (signal: AbortSignal) => new Promise<void>((done) => {
  if (signal.aborted) done()
  else signal.addEventListener('abort', () => done(), { once: true })
})

const duringDrain = async (failure: (signal: AbortSignal) => unknown) => {
  let entered!: () => void
  const running = new Promise<void>((done) => { entered = done })
  const run = subscribe(async (_job, { signal }) => { entered(); await aborted(signal); throw failure(signal) })
  await running
  run.subscription.stop()
  await run.subscription.done
  assert.equal(run.nacks.length, 1)
  assert.equal(run.nacks[0]!.attempt, 3)
  return run.nacks[0]!
}

test('a drain hand-back is a typed release', async () => {
  assert.equal(kindOf(await duringDrain((signal) => signal.reason)), 'release')
  const nack = await duringDrain(() => new Error('worker_drain'))
  assert.equal(kindOf(nack), 'release')
  assert.equal(reasonOf(nack), 'worker_drain')
})

test('an ordinary error or a delayed retry during a drain is not a release', async () => {
  const failure = await duringDrain(() => new Error('processing failed'))
  assert.equal(kindOf(failure), 'failure')
  assert.equal(reasonOf(failure), 'processing failed')
  assert.equal(kindOf(await duringDrain(() => new QueueRetryAfterError('later', 60_000))), 'defer')
  assert.equal(kindOf(await duringDrain(() => new QueueRetryAfterError('worker_drain', 60_000))), 'defer')
})

test('a worker_drain error without a drain is a failure, also when the stop follows it', async () => {
  let stop = () => undefined as void
  const run = subscribe(async () => { throw new Error('worker_drain') }, () => stop())
  stop = () => run.subscription.stop()
  await run.subscription.done
  assert.equal(kindOf(run.nacks[0]), 'failure')
})

test('abandoning at the deadline releases once with its reason', async () => {
  let entered!: () => void
  let finish!: () => void
  const running = new Promise<void>((done) => { entered = done })
  const release = new Promise<void>((done) => { finish = done })
  const run = subscribe(async () => { entered(); await release })
  await running
  await run.subscription.abandon('drain_deadline')
  finish()
  await run.subscription.done
  assert.deepEqual(run.nacks.map((nack) => [kindOf(nack), reasonOf(nack)]), [['release', 'drain_deadline']])
  assert.equal(run.acknowledged(), 0)
})

test('the provider sends Postgres a different write for a release than for a failure', async () => {
  const writes: string[] = []
  const pool = { query: async (sql: string, params: unknown[]) => {
    writes.push(JSON.stringify([sql, params]))
    return { rowCount: 1, rows: [{ status: 'pending' }] }
  } }
  const provider = new PgQueueProvider(pool as never, { listener: { subscribe: () => () => undefined, close: async () => undefined } })
  await provider.nack(claimed, { kind: 'failure', reason: 'x' })
  await provider.nack(claimed, 'x')
  await provider.nack(claimed, { kind: 'release', reason: 'x' })
  assert.equal(writes[0], writes[1])
  assert.notEqual(writes[0], writes[2])
})
