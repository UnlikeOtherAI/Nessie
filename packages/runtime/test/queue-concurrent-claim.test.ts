import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import { type QueueJob, type QueueHandlerContext } from '../src/queue.js'
import { withQueueTeamFixture } from './helpers/queue-team-fixture.js'

// Four production claim loops share one topic and one private worker boot.
// Original-source capture and content hydration use the restricted facade;
// only a real database can prove SKIP LOCKED claim ownership and overlap.
const deferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((settle) => { resolve = settle })
  return { promise, resolve }
}

test('subscriptions on one topic run different original-source jobs at once, each exactly once', async () => {
  await withQueueTeamFixture(async (fixture) => {
    const topic = `test.queue-concurrent-claim.${randomUUID()}`
    const provider = await fixture.createProvider()
    const lanes = 4
    const seeded = await Promise.all(Array.from({ length: lanes }, () => fixture.seedPendingJob(topic)))
    const claimed: string[] = []
    const allRunning = deferred()
    const release = deferred()
    let running = 0
    let mostRunning = 0
    const handler = async (job: QueueJob, context: QueueHandlerContext): Promise<void> => {
      // The original fresh operation sees only the row owned by its current receipt.
      await context.runWithFreshClaimAuthority(async () => {
        const rows = await fixture.scopedPool.query<{ id: string; team_id: string }>(
          'SELECT id,team_id FROM queue_jobs WHERE id=$1', [job.id],
        )
        assert.equal(rows.rows[0]!.id, job.id)
        assert.equal(rows.rows[0]!.team_id, job.teamId)
      })
      assert.equal(await provider.acknowledge({ ...job }), false, 'a copied tuple is not the original claim')
      claimed.push(job.id)
      running += 1
      mostRunning = Math.max(mostRunning, running)
      if (running === lanes) allRunning.resolve()
      await release.promise
      running -= 1
    }
    const subscriptions = Array.from({ length: lanes }, () =>
      provider.subscribe(topic, handler, { pollIntervalMs: 25 }))
    const deadline = new AbortController()
    try {
      const timedOut = await Promise.race([
        allRunning.promise.then(() => false),
        delay(10_000, undefined, { signal: deadline.signal }).then(() => true),
      ])
      assert.equal(timedOut, false, `only ${mostRunning} of ${lanes} jobs ever ran at once`)
      deadline.abort()
      assert.equal(mostRunning, lanes)
      assert.deepEqual([...claimed].sort(), [...seeded].sort(), 'every job was claimed, none twice')
      release.resolve()
      for (let poll = 0; poll < 200; poll += 1) {
        const done = await fixture.query<{ count: string }>(
          "SELECT count(*) FROM queue_jobs WHERE topic=$1 AND status='done'", [topic],
        )
        if (Number(done.rows[0]?.count) === lanes) break
        await delay(25)
      }
      const rows = await fixture.query<{ attempt: number; status: string }>(
        'SELECT status,attempt FROM queue_jobs WHERE topic=$1', [topic],
      )
      assert.deepEqual(rows.rows.map((row) => `${row.status}:${row.attempt}`),
        Array.from({ length: lanes }, () => 'done:1'))
      assert.equal(claimed.length, lanes)
    } finally {
      deadline.abort()
      release.resolve()
      for (const subscription of subscriptions) subscription.stop()
      await Promise.all(subscriptions.map((subscription) => subscription.done))
    }
  })
})
