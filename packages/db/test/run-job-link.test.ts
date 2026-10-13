import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import { Prisma } from '@prisma/client'

import {
  findRunExecuteJob,
  linkRunJobHistoryPage,
  RUN_JOB_LINK_BACKFILL_TOPIC,
  runJobLinkBackfillCursor,
  scheduleRunJobLinkBackfill,
} from '../src/run-job-link.js'
import { barrierClient } from './run-liveness-fixture.js'

// The run ↔ job link from the readers' side
// (docs/plans/2026-10-12-run-liveness-and-ownership.md, D1): a run's job is
// found through `queue_jobs.run_id`, a history row written before the link is
// still found for one release, and the backfill links those rows a bounded
// page at a time without waiting on a live job.
//
// `queue_jobs.run_id` has no foreign key, so the runs here are bare ids. The
// trigger links every insert; a history row from before the link is made by
// clearing it, which is exactly what the previous release's rows look like.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
const prisma = barrierClient()
test.after(async () => { await prisma.$disconnect() })

type Seeded = { id: string; runId: string }

/**
 * `run.execute` rows (and a job of another topic) whose ids sit in a range of
 * their own, so a page that starts below them reads exactly them — other
 * suites share this database and the walk must not reach their rows.
 */
const seedRange = async (rows: Array<{
  linked: boolean
  runId?: string
  status?: string
  topic?: string
}>): Promise<{ afterId: string; cleanup: () => Promise<void>; seeded: Seeded[] }> => {
  const prefix = randomUUID().slice(0, 8)
  const seeded: Seeded[] = []
  for (const [index, row] of rows.entries()) {
    const id = `${prefix}-0000-4000-8000-${String(index + 1).padStart(12, '0')}`
    const runId = row.runId ?? randomUUID()
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO queue_jobs (id, topic, payload, status, attempt, max_attempts, enqueued_at)
      VALUES (${id}::uuid, ${row.topic ?? 'run.execute'}, ${JSON.stringify({ runId })}::jsonb,
        ${row.status ?? 'done'}, 1, 3, now() - make_interval(secs => ${rows.length - index}))`)
    if (!row.linked) {
      await prisma.$executeRaw(Prisma.sql`UPDATE queue_jobs SET run_id = NULL WHERE id = ${id}::uuid`)
    }
    seeded.push({ id, runId })
  }
  return {
    afterId: `${prefix}-0000-0000-0000-000000000000`,
    cleanup: async () => {
      await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs WHERE id = ANY(${seeded.map((row) => row.id)}::uuid[])`)
    },
    seeded,
  }
}

/** The backfill's own job, held by a claim at `attempt`, under a topic nobody subscribes to. */
const seedBackfillJob = async (attempt: number): Promise<{ attempt: number; id: string }> => {
  const id = randomUUID()
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO queue_jobs (id, topic, payload, status, attempt, max_attempts, enqueued_at, locked_until)
    VALUES (${id}::uuid, ${`test.run-job-link.${randomUUID()}`}, '{"afterId":null}'::jsonb,
      'processing', ${attempt}, 10, now(), now() + interval '5 minutes')`)
  return { attempt, id }
}

const deferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((innerResolve) => { resolve = innerResolve })
  return { promise, resolve }
}

const runIdOf = async (id: string): Promise<string | null> =>
  (await prisma.queueJob.findUniqueOrThrow({ where: { id }, select: { runId: true } })).runId

runDatabaseTest('a run\'s job is found through the link, and a history row through the payload', async () => {
  const range = await seedRange([{ linked: false }, { linked: true }])
  try {
    const [history, linked] = range.seeded
    const find = (runId: string) => findRunExecuteJob(runId, (where) =>
      prisma.queueJob.findFirst({ where, select: { id: true } }))
    assert.equal((await find(linked!.runId))?.id, linked!.id)
    assert.equal((await find(history!.runId))?.id, history!.id, 'a history row without the link was lost')
    assert.equal(await find(randomUUID()), null)
  } finally {
    await range.cleanup()
  }
})

runDatabaseTest('the link wins over a history row of the same run', async () => {
  const runId = randomUUID()
  const range = await seedRange([{ linked: false, runId }, { linked: true, runId, status: 'pending' }])
  try {
    const found = await findRunExecuteJob(runId, (where) =>
      prisma.queueJob.findFirst({ where, orderBy: { enqueuedAt: 'asc' }, select: { id: true } }))
    assert.equal(found?.id, range.seeded[1]!.id)
  } finally {
    await range.cleanup()
  }
})

runDatabaseTest('a backfill page links history rows only, and records its cursor on its own claim', async () => {
  const range = await seedRange([
    { linked: false },
    { linked: false, status: 'dead' },
    { linked: false, topic: 'orchestrate.decide' },
    { linked: true, status: 'pending' },
  ])
  const notUuid = range.seeded[1]!.id
  await prisma.$executeRaw(Prisma.sql`
    UPDATE queue_jobs SET payload = '{"runId":"not-a-uuid"}'::jsonb WHERE id = ${notUuid}::uuid`)
  const claim = await seedBackfillJob(2)
  try {
    const page = await linkRunJobHistoryPage(prisma, { afterId: range.afterId, claim, pageSize: 4 })
    assert.deepEqual(page, { lastId: range.seeded[3]!.id, linked: 1, progressed: true })
    assert.equal(await runIdOf(range.seeded[0]!.id), range.seeded[0]!.runId)
    assert.equal(await runIdOf(notUuid), null, 'a payload runId that is no uuid was linked')
    assert.equal(await runIdOf(range.seeded[2]!.id), null, 'a job of another topic was linked')
    const job = await prisma.queueJob.findUniqueOrThrow({ where: { id: claim.id } })
    assert.equal(runJobLinkBackfillCursor(job.payload), range.seeded[3]!.id)

    // A holder that lost the claim may link (idempotently) but never moves the cursor.
    const stale = await linkRunJobHistoryPage(prisma,
      { afterId: range.afterId, claim: { ...claim, attempt: 1 }, pageSize: 2 })
    assert.equal(stale.progressed, false)
    assert.equal(runJobLinkBackfillCursor(
      (await prisma.queueJob.findUniqueOrThrow({ where: { id: claim.id } })).payload), range.seeded[3]!.id)
  } finally {
    await range.cleanup()
    await prisma.queueJob.delete({ where: { id: claim.id } })
  }
})

runDatabaseTest('a backfill page never waits on a live job a claim is holding', async () => {
  const range = await seedRange([{ linked: false }, { linked: true, status: 'processing' }])
  const claim = await seedBackfillJob(1)
  const releaseHolder = deferred()
  const holding = deferred()
  // A claim or a settle in flight on the live row: its row lock, held open.
  const holder = prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM queue_jobs WHERE id = ${range.seeded[1]!.id}::uuid FOR UPDATE`)
    holding.resolve()
    await releaseHolder.promise
  }, { timeout: 30_000 })
  try {
    await holding.promise
    const page = await Promise.race([
      linkRunJobHistoryPage(prisma, { afterId: range.afterId, claim, pageSize: 2 }),
      delay(5_000).then(() => 'waited' as const),
    ])
    assert.notEqual(page, 'waited', 'the backfill queued behind a live job\'s row lock')
    assert.equal(await runIdOf(range.seeded[0]!.id), range.seeded[0]!.runId)
  } finally {
    releaseHolder.resolve()
    await holder
    await range.cleanup()
    await prisma.queueJob.delete({ where: { id: claim.id } })
  }
})

runDatabaseTest('every worker schedules the backfill and there is one job, revived when it died', async () => {
  const clear = () => prisma.queueJob.deleteMany({ where: { idempotencyKey: RUN_JOB_LINK_BACKFILL_TOPIC } })
  await clear()
  try {
    const scheduled = await Promise.all(Array.from({ length: 6 }, () => scheduleRunJobLinkBackfill(prisma)))
    assert.equal(scheduled.filter(Boolean).length, 1)
    const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: RUN_JOB_LINK_BACKFILL_TOPIC } })
    assert.deepEqual([job.topic, job.status, job.payload], [RUN_JOB_LINK_BACKFILL_TOPIC, 'pending', { afterId: null }])

    // A database outage spent its attempts mid-walk.
    const cursor = randomUUID()
    await prisma.queueJob.update({ where: { id: job.id }, data: {
      status: 'dead', attempt: 10, maxAttempts: 10, payload: { afterId: cursor }, errorMessage: 'outage',
    } })
    const revived = await Promise.all(Array.from({ length: 3 }, () => scheduleRunJobLinkBackfill(prisma)))
    assert.equal(revived.filter(Boolean).length, 1)
    const back = await prisma.queueJob.findUniqueOrThrow({ where: { id: job.id } })
    assert.deepEqual([back.status, back.attempt, back.maxAttempts, back.errorMessage], ['pending', 10, 20, null])
    assert.equal(runJobLinkBackfillCursor(back.payload), cursor, 'the revived walk lost its cursor')

    // A finished walk stays finished.
    await prisma.queueJob.update({ where: { id: job.id }, data: { status: 'done' } })
    assert.equal(await scheduleRunJobLinkBackfill(prisma), false)
    assert.equal((await prisma.queueJob.findUniqueOrThrow({ where: { id: job.id } })).status, 'done')
  } finally {
    await clear()
  }
})
