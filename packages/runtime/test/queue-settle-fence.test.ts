import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import {
  LOCK_RENEWAL_FAILED_REASON, QueueRetryAfterError,
  type PgQueueProvider, type QueueJob, type QueueSubscription,
} from '../src/queue.js'
import { withQueueTeamFixture, type QueueTeamFixture } from './helpers/queue-team-fixture.js'

// Each job is captured under its real original human session before either
// worker boot claims it. The controlled lease expiry is fixture setup; claim,
// hydrate, renewed authority and fenced settles are actual restricted operations.
const uniqueTopic = (): string => `test.queue-settle-fence.${randomUUID()}`
type JobRow = {
  attempt: number; error_message: string | null; id: string; locked_until: Date | null; status: string
}
const readJob = async (fixture: QueueTeamFixture, jobId: string): Promise<JobRow> =>
  (await fixture.query<JobRow>(
    'SELECT id,status,attempt,error_message,locked_until FROM queue_jobs WHERE id=$1', [jobId],
  )).rows[0]!
const deferred = <T = void>(): { promise: Promise<T>; resolve: (value: T) => void } => {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((innerResolve) => { resolve = innerResolve })
  return { promise, resolve }
}
const until = async <T>(work: Promise<T>, milliseconds = 10_000): Promise<T> => {
  const timeout = new AbortController()
  try {
    return await Promise.race([work, delay(milliseconds, undefined, { signal: timeout.signal }).then(() => {
      throw new Error('The original-source queue race did not reach its bounded gate.')
    })])
  } finally { timeout.abort() }
}

test('a retry-after failure preserves retry capacity and stays pending until due', async () => {
  await withQueueTeamFixture(async (fixture) => {
    const topic = uniqueTopic()
    const provider = await fixture.createProvider()
    const jobId = await fixture.seedPendingJob(topic)
    const initial = (await fixture.query<{ attempt: number; max_attempts: number }>(
      'SELECT attempt,max_attempts FROM queue_jobs WHERE id=$1', [jobId],
    )).rows[0]!
    let subscription: QueueSubscription | undefined
    subscription = provider.subscribe(topic, async () => {
      subscription?.stop()
      throw new QueueRetryAfterError('wait for a stale external lease', 2_000)
    }, { pollIntervalMs: 25 })
    try {
      await until(subscription.done)
      const result = await fixture.query<JobRow & { enqueued_at: Date; max_attempts: number }>(
        `SELECT id,status,attempt,max_attempts,error_message,locked_until,enqueued_at
         FROM queue_jobs WHERE id=$1`, [jobId],
      )
      const row = result.rows[0]!
      assert.equal(row.status, 'pending')
      assert.equal(row.attempt, 1)
      assert.equal(row.max_attempts, initial.max_attempts + 1)
      assert.equal(row.max_attempts - row.attempt, initial.max_attempts - initial.attempt,
        'Retry-after keeps the original retry capacity rather than consuming an attempt')
      // The metadata broker persists its closed outcome, never arbitrary handler text.
      assert.equal(row.error_message, 'retry')
      assert.ok(row.enqueued_at.getTime() > Date.now() + 1_000)
    } finally { subscription.stop(); await until(subscription.done) }
  })
})

type Superseded = {
  claimA: QueueJob; claimB: QueueJob; holder: PgQueueProvider
  releaseA: () => void; releaseB: () => void; settledA: Promise<void>; stopAll: () => Promise<void>
}
const supersedeClaim = async (
  fixture: QueueTeamFixture,
  topic: string,
  outcomeA: 'acknowledge' | 'nack',
): Promise<Superseded> => {
  const jobId = await fixture.seedPendingJob(topic)
  const instanceA = await fixture.createProvider()
  const instanceB = await fixture.createProvider()
  const claimedA = deferred<QueueJob>()
  const releaseA = deferred()
  const subscriptionA = instanceA.subscribe(topic, async (job, context) => {
    claimedA.resolve(job)
    await releaseA.promise
    await assert.rejects(context.runWithFreshClaimAuthority(async () => fixture.scopedPool.query(
      'SELECT id FROM queue_jobs WHERE id=$1', [job.id],
    )), /authority|scope|retired/i)
    if (outcomeA === 'nack') throw new Error('handler failed after losing the claim')
  }, { pollIntervalMs: 25 })
  let subscriptionB: QueueSubscription | undefined
  const releaseB = deferred()
  try {
    const claimA = await until(claimedA.promise)
    await fixture.expireJobLock(jobId)
    const claimedB = deferred<QueueJob>()
    subscriptionB = instanceB.subscribe(topic, async (job) => {
      claimedB.resolve(job)
      await releaseB.promise
    }, { pollIntervalMs: 25 })
    const claimB = await until(claimedB.promise)
    assert.equal(claimB.id, claimA.id)
    assert.equal(claimB.attempt, claimA.attempt + 1)
    assert.notEqual(claimB.receiptId, claimA.receiptId)
    assert.notEqual(claimB.fence, claimA.fence)
    subscriptionA.stop()
    const stopAll = async (): Promise<void> => {
      releaseA.resolve(); releaseB.resolve(); subscriptionA.stop(); subscriptionB!.stop()
      await until(Promise.all([subscriptionA.done, subscriptionB!.done]))
    }
    return { claimA, claimB, holder: instanceB, releaseA: () => releaseA.resolve(),
      releaseB: () => releaseB.resolve(), settledA: subscriptionA.done, stopAll }
  } catch (error) {
    releaseA.resolve(); releaseB.resolve(); subscriptionA.stop(); subscriptionB?.stop()
    await until(Promise.all([subscriptionA.done, subscriptionB?.done]))
    throw error
  }
}

test('a superseded worker cannot nack the job its successor is running', async () => {
  await withQueueTeamFixture(async (fixture) => {
    const race = await supersedeClaim(fixture, uniqueTopic(), 'nack')
    try {
      race.releaseA()
      await until(race.settledA)
      const row = await readJob(fixture, race.claimA.id)
      assert.equal(row.status, 'processing')
      assert.equal(row.attempt, race.claimB.attempt)
      assert.equal(row.error_message, null)
      assert.ok(row.locked_until && row.locked_until.getTime() > Date.now())
    } finally { await race.stopAll() }
  })
})

test('a superseded worker cannot acknowledge the job its successor is running', async () => {
  await withQueueTeamFixture(async (fixture) => {
    const race = await supersedeClaim(fixture, uniqueTopic(), 'acknowledge')
    try {
      race.releaseA()
      await until(race.settledA)
      const row = await readJob(fixture, race.claimA.id)
      assert.equal(row.status, 'processing')
      assert.equal(row.attempt, race.claimB.attempt)
      assert.equal(row.error_message, null)
      assert.ok(row.locked_until && row.locked_until.getTime() > Date.now())
    } finally { await race.stopAll() }
  })
})

test('copied claims refuse settlement while the original owning boot can still settle', async () => {
  await withQueueTeamFixture(async (fixture) => {
    const race = await supersedeClaim(fixture, uniqueTopic(), 'acknowledge')
    try {
      const outsider = await fixture.createProvider()
      assert.equal(await outsider.nack(race.claimA, 'stale'), false)
      assert.equal(await outsider.acknowledge(race.claimA), false)
      assert.equal(await outsider.acknowledge(race.claimB), false, 'copying B does not transfer its private boot')
      assert.equal(await race.holder.acknowledge({ ...race.claimB }), false)
      assert.equal(await race.holder.acknowledge(race.claimB), true)
      const row = await readJob(fixture, race.claimA.id)
      assert.equal(row.status, 'done')
      assert.equal(row.error_message, null)
    } finally { await race.stopAll() }
  })
})

test('a re-claim aborts the superseded handler instead of letting it finish', async () => {
  await withQueueTeamFixture(async (fixture) => {
    const topic = uniqueTopic()
    const jobId = await fixture.seedPendingJob(topic)
    const instanceA = await fixture.createProvider({ lockTtlSeconds: 3 })
    const instanceB = await fixture.createProvider()
    const claimedA = deferred<QueueJob>()
    let abortReason: unknown
    let subscriptionA: QueueSubscription | undefined
    subscriptionA = instanceA.subscribe(topic, async (job, { signal }) => {
      claimedA.resolve(job)
      await until(new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => resolve(), { once: true })
      }))
      abortReason = signal.aborted ? signal.reason : undefined
      subscriptionA?.stop()
    }, { pollIntervalMs: 25 })
    let subscriptionB: QueueSubscription | undefined
    const releaseB = deferred()
    try {
      await until(claimedA.promise)
      // Exact queue/receipt lease equality makes one controlled expiry enough;
      // a stale owner cannot renew over it. No global expiry poller is required.
      await fixture.expireJobLock(jobId)
      const claimedB = deferred<QueueJob>()
      subscriptionB = instanceB.subscribe(topic, async (job) => {
        claimedB.resolve(job)
        await releaseB.promise
      }, { pollIntervalMs: 25 })
      const claimB = await until(claimedB.promise)
      await until(subscriptionA.done)
      assert.equal((abortReason as Error | undefined)?.message, LOCK_RENEWAL_FAILED_REASON)
      const row = await readJob(fixture, jobId)
      assert.equal(row.status, 'processing')
      assert.equal(row.attempt, claimB.attempt)
      assert.equal(row.error_message, null)
    } finally {
      releaseB.resolve(); subscriptionA.stop(); subscriptionB?.stop()
      await until(Promise.all([subscriptionA.done, subscriptionB?.done]))
    }
  })
})
