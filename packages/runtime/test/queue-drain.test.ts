import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import {
  expireDeadQueueJobs, LOCK_EXPIRED_AT_MAX_ATTEMPTS_REASON, LOCK_RENEWAL_FAILED_REASON,
  type QueueHandlerContext, type QueueSubscription,
} from '../src/queue.js'
import { withQueueTeamFixture, type QueueTeamFixture } from './helpers/queue-team-fixture.js'

const uniqueTopic = (): string => `test.queue-drain.${randomUUID()}`
type JobRow = {
  attempt: number; error_message: string | null; id: string; locked_until: Date | null; status: string
}
const readJobs = async (fixture: QueueTeamFixture, topic: string): Promise<JobRow[]> =>
  (await fixture.query<JobRow>(
    'SELECT id,status,attempt,error_message,locked_until FROM queue_jobs WHERE topic=$1 ORDER BY enqueued_at', [topic],
  )).rows
const deferred = <T = void>(): { promise: Promise<T>; resolve: (value: T) => void } => {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((innerResolve) => { resolve = innerResolve })
  return { promise, resolve }
}
const until = async <T>(work: Promise<T>, milliseconds = 10_000): Promise<T> => {
  const timeout = new AbortController()
  try {
    return await Promise.race([work, delay(milliseconds, undefined, { signal: timeout.signal }).then(() => {
      throw new Error('The genuinely admitted queue handler did not reach its bounded gate.')
    })])
  } finally { timeout.abort() }
}

test('a draining subscription claims nothing more', async () => {
  await withQueueTeamFixture(async (fixture) => {
    const topic = uniqueTopic()
    const provider = await fixture.createProvider()
    await fixture.seedPendingJob(topic, { seq: 1 })
    await fixture.seedPendingJob(topic, { seq: 2 })
    const claimed = deferred()
    const release = deferred()
    let handled = 0
    const subscription = provider.subscribe(topic, async () => {
      handled += 1
      claimed.resolve()
      await release.promise
    }, { pollIntervalMs: 25 })
    try {
      await until(claimed.promise)
      subscription.stop()
      release.resolve()
      await until(subscription.done)
      assert.equal(handled, 1)
      const rows = await readJobs(fixture, topic)
      assert.equal(rows.filter((row) => row.status === 'done').length, 1)
      const pending = rows.filter((row) => row.status === 'pending')
      assert.equal(pending.length, 1)
      assert.equal(pending[0]!.attempt, 0)
    } finally { release.resolve(); subscription.stop(); await until(subscription.done) }
  })
})

test('a handler that completes during a drain is acked', async () => {
  await withQueueTeamFixture(async (fixture) => {
    const topic = uniqueTopic()
    const provider = await fixture.createProvider()
    const jobId = await fixture.seedPendingJob(topic, { seq: 1 })
    const claimed = deferred()
    const release = deferred()
    const subscription = provider.subscribe(topic, async () => {
      claimed.resolve()
      await release.promise
    }, { pollIntervalMs: 25 })
    try {
      await until(claimed.promise)
      subscription.stop()
      release.resolve()
      await until(subscription.done)
      const rows = await readJobs(fixture, topic)
      assert.equal(rows.length, 1)
      assert.equal(rows[0]!.id, jobId)
      assert.equal(rows[0]!.status, 'done')
      assert.equal(rows[0]!.locked_until, null)
    } finally { release.resolve(); subscription.stop(); await until(subscription.done) }
  })
})

test('two consecutive lock-renewal failures abort the handler and settle nothing', async () => {
  await withQueueTeamFixture(async (fixture) => {
    const topic = uniqueTopic()
    const provider = await fixture.createProvider({ lockTtlSeconds: 3 })
    const jobId = await fixture.seedPendingJob(topic, { seq: 1 })
    const claimed = deferred()
    let abortReason: unknown
    let subscription: QueueSubscription | undefined
    subscription = provider.subscribe(topic, async (_job, { signal }) => {
      claimed.resolve()
      await until(new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => resolve(), { once: true })
      }), 6_000)
      abortReason = signal.aborted ? signal.reason : undefined
      subscription?.stop()
    }, { pollIntervalMs: 25 })
    try {
      await until(claimed.promise)
      // A fixed migrator-only fixture mutation simulates a competing owner;
      // product execution and verification always use the restricted facade.
      await fixture.takeClaim(jobId)
      await until(subscription.done)
      assert.equal((abortReason as Error | undefined)?.message, LOCK_RENEWAL_FAILED_REASON)
      const rows = await readJobs(fixture, topic)
      assert.equal(rows[0]!.error_message, null)
      assert.equal(rows[0]!.status, 'pending')
      assert.equal(rows[0]!.attempt, 1)
    } finally { subscription.stop(); await until(subscription.done) }
  })
})

test('the claim timeout arm skips a job already at max_attempts', async () => {
  await withQueueTeamFixture(async (fixture) => {
    const topic = uniqueTopic()
    const provider = await fixture.createProvider()
    const maxedOut = await fixture.seedStuckJob(topic, { attempt: 3, maxAttempts: 3, olderBySeconds: 600 })
    const retryable = await fixture.seedStuckJob(topic, { attempt: 1, maxAttempts: 3, olderBySeconds: 300 })
    const handledIds: string[] = []
    let subscription: QueueSubscription | undefined
    subscription = provider.subscribe(topic, async (job) => {
      handledIds.push(job.id)
      subscription?.stop()
    }, { pollIntervalMs: 25 })
    try {
      await until(subscription.done)
      assert.deepEqual(handledIds, [retryable])
      const rows = await readJobs(fixture, topic)
      assert.equal(rows.find((row) => row.id === maxedOut)!.status, 'processing')
      assert.equal(rows.find((row) => row.id === maxedOut)!.attempt, 3)
      assert.equal(rows.find((row) => row.id === retryable)!.status, 'done')
    } finally { subscription.stop(); await until(subscription.done) }
  })
})

test('expireDeadQueueJobs retires only its exact expired target', async () => {
  await withQueueTeamFixture(async (fixture) => {
    const topic = uniqueTopic()
    const maxedOut = await fixture.seedStuckJob(topic, { attempt: 3, maxAttempts: 3, olderBySeconds: 600 })
    const otherExpired = await fixture.seedStuckJob(topic, { attempt: 3, maxAttempts: 3, olderBySeconds: 500 })
    const retryable = await fixture.seedStuckJob(topic, { attempt: 1, maxAttempts: 3, olderBySeconds: 300 })
    // Human scope cannot become a mechanical retirement capability.
    await assert.rejects(fixture.run(() => expireDeadQueueJobs(fixture.scopedPool, maxedOut)))
    const selected: string[] = []
    await fixture.runExpirySweep(async (target) => {
      selected.push(target.id)
      if (target.id !== maxedOut) return
      assert.equal(await expireDeadQueueJobs(fixture.scopedPool, otherExpired), 0,
        'Even another eligible same-team job is outside this exact receipt')
      assert.equal(await expireDeadQueueJobs(fixture.scopedPool, retryable), 0)
      assert.equal(await expireDeadQueueJobs(fixture.scopedPool, target.id), 1)
    })
    assert.deepEqual(selected.sort(), [maxedOut, otherExpired].sort())
    const rows = await readJobs(fixture, topic)
    const row = rows.find((job) => job.id === maxedOut)!
    assert.equal(row.status, 'dead')
    assert.equal(row.error_message, LOCK_EXPIRED_AT_MAX_ATTEMPTS_REASON)
    assert.equal(row.locked_until, null)
    // Even another eligible row is outside this continuation's exact target.
    assert.equal(rows.find((job) => job.id === otherExpired)!.status, 'processing')
    assert.equal(rows.find((job) => job.id === retryable)!.status, 'processing')
  })
})

const DRAIN_DEADLINE_REASON = 'worker_drain_timeout'

test('a handler completing as the deadline fires keeps its single winning settle', async () => {
  await withQueueTeamFixture(async (fixture) => {
    const topic = uniqueTopic()
    const claimed = deferred()
    const release = deferred()
    const ackEntered = deferred()
    const releaseAck = deferred()
    let finishing = false
    let finalAuthorizations = 0
    const provider = await fixture.createProvider({ beforeAuthorize: async () => {
      if (!finishing) return
      finalAuthorizations += 1
      ackEntered.resolve()
      await releaseAck.promise
    } })
    const jobId = await fixture.seedPendingJob(topic, { seq: 1 })
    const subscription = provider.subscribe(topic, async () => {
      claimed.resolve()
      await release.promise
      finishing = true
    }, { pollIntervalMs: 25 })
    try {
      await until(claimed.promise)
      subscription.stop()
      release.resolve()
      // Gate the actual original-proof admission at settle, before its fixed SQL.
      await until(ackEntered.promise)
      await subscription.abandon(DRAIN_DEADLINE_REASON)
      releaseAck.resolve()
      await until(subscription.done)
      assert.equal(finalAuthorizations, 1)
      const rows = await readJobs(fixture, topic)
      assert.equal(rows[0]!.id, jobId)
      assert.equal(rows[0]!.status, 'done')
      assert.equal(rows[0]!.error_message, null)
      assert.equal(rows[0]!.locked_until, null)
    } finally {
      release.resolve(); releaseAck.resolve(); subscription.stop(); await until(subscription.done)
    }
  })
})

test('a deadline releases the original claim once and denies its late straggler', async () => {
  await withQueueTeamFixture(async (fixture) => {
    const topic = uniqueTopic()
    const provider = await fixture.createProvider()
    const jobId = await fixture.seedPendingJob(topic, { seq: 1 })
    const claimed = deferred()
    const release = deferred()
    let original: QueueHandlerContext | undefined
    const subscription = provider.subscribe(topic, async (_job, context) => {
      original = context
      claimed.resolve()
      await release.promise
      await assert.rejects(context.runWithFreshClaimAuthority(async () => fixture.scopedPool.query(
        'SELECT id FROM queue_jobs WHERE id=$1', [jobId],
      )), /retired|scope|authority/i)
    }, { pollIntervalMs: 25 })
    try {
      await until(claimed.promise)
      await subscription.abandon(DRAIN_DEADLINE_REASON)
      assert.ok(original)
      release.resolve()
      await until(subscription.done)
      const rows = await readJobs(fixture, topic)
      assert.equal(rows[0]!.id, jobId)
      assert.equal(rows[0]!.status, 'pending')
      assert.equal(rows[0]!.error_message, 'abandoned')
      assert.equal(rows[0]!.locked_until, null)
    } finally { release.resolve(); subscription.stop(); await until(subscription.done) }
  })
})
