import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, type PrismaClient } from '@prisma/client'

import { recordRunAdmission } from '../src/independent-run-admission.js'
import { seedExplicitStartDelivery } from './explicit-start-fixture.js'
import { enqueueQueueJob } from '../src/queue.js'
import {
  executorLiveSql,
  queueJobLiveSql,
  runCancelDeadlinePassedSql,
  runClaimableSql,
  runHasRecoveryPathSql,
  runOrphanedSql,
  runWaitOpenSql,
  RUN_STOP_DEADLINE_MS,
} from '../src/run-recovery.js'
import { barrierClient, createJob, createRun, seedLiveness, type LivenessSeed } from './run-liveness-fixture.js'

// The I1 state table (docs/plans/2026-10-12-run-liveness-and-ownership.md)
// decided deterministically against real rows, and the two triggers that keep
// its inputs true for every writer: the `run.execute` job link and the Stop
// deadline.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Verdict = {
  claimable: boolean
  deadline_passed: boolean
  executor_live: boolean
  has_path: boolean
  orphaned: boolean
  wait_open: boolean
}

const verdict = async (prisma: PrismaClient, runId: string): Promise<Verdict> =>
  (await prisma.$queryRaw<Verdict[]>(Prisma.sql`
    SELECT ${executorLiveSql('r')} AS executor_live, ${runClaimableSql('r')} AS claimable,
      ${runHasRecoveryPathSql('r')} AS has_path, ${runOrphanedSql('r')} AS orphaned,
      ${runCancelDeadlinePassedSql('r')} AS deadline_passed, ${runWaitOpenSql('r')} AS wait_open
    FROM runs r WHERE r.id = ${runId}::uuid
  `))[0]!

const jobLive = async (prisma: PrismaClient, jobId: string): Promise<boolean> =>
  (await prisma.$queryRaw<{ live: boolean }[]>(Prisma.sql`
    SELECT ${queueJobLiveSql('j')} AS live FROM queue_jobs j WHERE j.id = ${jobId}::uuid
  `))[0]!.live

const pathOf = async (prisma: PrismaClient, runId: string) => {
  const { has_path: hasPath, orphaned } = await verdict(prisma, runId)
  return { hasPath, orphaned }
}

runDatabaseTest('a queue job is live while it will still be claimed', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const runId = await createRun(prisma, seed, { status: 'pending' })
  const live = (state: Parameters<typeof createJob>[3]) =>
    createJob(prisma, seed, runId, state).then((id) => jobLive(prisma, id))

  assert.equal(await live({ status: 'pending' }), true)
  assert.equal(await live({ status: 'processing', lockInSeconds: 120, attempt: 3, maxAttempts: 3 }), true)
  assert.equal(await live({ status: 'processing', lockInSeconds: -10, attempt: 1, maxAttempts: 3 }), true)
  // Expired at its last attempt: the dead-letter sweep takes it, nothing claims it.
  assert.equal(await live({ status: 'processing', lockInSeconds: -10, attempt: 3, maxAttempts: 3 }), false)
  assert.equal(await live({ status: 'done' }), false)
  assert.equal(await live({ status: 'dead' }), false)

  // A held budget is live only while its preparation is.
  const heldRun = await createRun(prisma, seed, { status: 'pending' })
  const held = await createJob(prisma, seed, heldRun, { status: 'budget_held' })
  assert.equal(await jobLive(prisma, held), false)
  const preparation = await createJob(prisma, seed, heldRun, { status: 'dead', topic: 'run.credit-budget.prepare',
    idempotencyKey: `run-credit-budget:${heldRun}`, attempt: 10, maxAttempts: 10 })
  assert.equal(await jobLive(prisma, held), false)
  await prisma.$executeRaw(Prisma.sql`UPDATE queue_jobs SET status = 'pending' WHERE id = ${preparation}::uuid`)
  assert.equal(await jobLive(prisma, held), true)
})

runDatabaseTest('pending and running runs have a path while a job, an executor or a task set moves them', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })

  const unlinked = await createRun(prisma, seed, { status: 'pending' })
  assert.deepEqual(await pathOf(prisma, unlinked), { hasPath: false, orphaned: true })
  await createJob(prisma, seed, unlinked, { status: 'dead', attempt: 3 })
  assert.deepEqual(await pathOf(prisma, unlinked), { hasPath: false, orphaned: true })
  await createJob(prisma, seed, unlinked, { status: 'pending' })
  assert.deepEqual(await pathOf(prisma, unlinked), { hasPath: true, orphaned: false })

  // Another topic's job, or one naming another run, is not this run's path.
  const foreign = await createRun(prisma, seed, { status: 'pending' })
  await createJob(prisma, seed, foreign, { status: 'pending', topic: 'run.completion.followup' })
  await assert.rejects(createJob(prisma, seed, foreign, { status: 'pending', payloadRunId: randomUUID() }),
    /INDEPENDENT_RUN_ADMISSION_REQUIRED/)
  assert.deepEqual(await pathOf(prisma, foreign), { hasPath: false, orphaned: true })

  const live = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 10, executorToken: randomUUID() })
  assert.deepEqual(await verdict(prisma, live), { claimable: false, deadline_passed: false, executor_live: true,
    has_path: true, orphaned: false, wait_open: false })

  const silent = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 300, executorToken: randomUUID() })
  assert.deepEqual(await verdict(prisma, silent), { claimable: true, deadline_passed: false, executor_live: false,
    has_path: false, orphaned: true, wait_open: false })
  await createJob(prisma, seed, silent, { status: 'processing', lockInSeconds: -30, attempt: 1, maxAttempts: 3 })
  assert.deepEqual(await pathOf(prisma, silent), { hasPath: true, orphaned: false })

  // The one registered non-queue starter: a task-set attempt still driving the run.
  const { id: attemptId, runId: attemptRun } = await seedTaskSetAttempt(prisma, seed, t)
  assert.deepEqual(await pathOf(prisma, attemptRun), { hasPath: true, orphaned: false })
  await prisma.$executeRaw(Prisma.sql`UPDATE task_set_attempts SET status = 'interrupted' WHERE id = ${attemptId}::uuid`)
  assert.deepEqual(await pathOf(prisma, attemptRun), { hasPath: false, orphaned: true })
})

runDatabaseTest('a suspended run has a path while its recorded wait is open; an unrecorded one is never repaired',
  async (t) => {
    const prisma = barrierClient()
    const seed = await seedLiveness(prisma)
    t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })

    const open = await createRun(prisma, seed, { status: 'waiting_approval', waitKind: 'approval',
      waitRef: randomUUID(), waitExpiresInSeconds: 600 })
    assert.deepEqual(await pathOf(prisma, open), { hasPath: true, orphaned: false })
    const unbounded = await createRun(prisma, seed, { status: 'waiting_input', waitKind: 'pending_input' })
    assert.deepEqual(await pathOf(prisma, unbounded), { hasPath: true, orphaned: false })
    const expired = await createRun(prisma, seed, { status: 'waiting_input', waitKind: 'card',
      waitRef: randomUUID(), waitExpiresInSeconds: -1 })
    assert.deepEqual(await pathOf(prisma, expired), { hasPath: false, orphaned: true })
    // Suspended before the registry: reported, never repaired.
    const legacy = await createRun(prisma, seed, { status: 'waiting_input' })
    assert.deepEqual(await pathOf(prisma, legacy), { hasPath: false, orphaned: false })

    for (const status of ['completed', 'failed', 'cancelled'] as const) {
      assert.deepEqual(await pathOf(prisma, await createRun(prisma, seed, { status })),
        { hasPath: true, orphaned: false }, status)
    }
  })

runDatabaseTest('a passed Stop deadline ends an active run whatever its heartbeat says', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const wedged = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 1,
    executorToken: randomUUID(), cancelRequested: true, cancelDeadlineInSeconds: -1 })
  assert.equal((await verdict(prisma, wedged)).deadline_passed, true)
  assert.equal((await verdict(prisma, wedged)).executor_live, true)
  const stopping = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 1,
    executorToken: randomUUID(), cancelRequested: true, cancelDeadlineInSeconds: 20 })
  assert.equal((await verdict(prisma, stopping)).deadline_passed, false)
  const ended = await createRun(prisma, seed, { status: 'cancelled', cancelDeadlineInSeconds: -100 })
  assert.equal((await verdict(prisma, ended)).deadline_passed, false)
})

runDatabaseTest('every run.execute insert is linked to its run, whichever writer made it', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const runId = await createRun(prisma, seed, { status: 'pending' })
  const linkOf = async (key: string): Promise<string | null> =>
    (await prisma.$queryRaw<{ run_id: string | null }[]>(Prisma.sql`
      SELECT run_id::text FROM queue_jobs WHERE idempotency_key = ${key}
    `))[0]!.run_id

  const key = `liveness-link:${randomUUID()}`
  const payload = { runId, threadId: seed.threadId, agentId: seed.agentId }
  await prisma.$transaction(async tx => {
    await recordRunAdmission(tx, runId, true)
    await enqueueQueueJob(tx, { idempotencyKey: key, topic: 'run.execute', payload })
  })
  assert.equal(await linkOf(key), runId)

  const other = `liveness-link:${randomUUID()}`
  await enqueueQueueJob(prisma, { idempotencyKey: other, topic: 'run.completion.followup', payload })
  assert.equal(await linkOf(other), null)

  // An unlinked execution or a second write using the consumed permit fails.
  await assert.rejects(prisma.queueJob.create({ data: { topic: 'run.execute',
    payload: { threadId: seed.threadId } } }), /INDEPENDENT_RUN_ADMISSION_REQUIRED/)
  await assert.rejects(prisma.queueJob.create({ data: { topic: 'run.execute', payload } }),
    /INDEPENDENT_RUN_ADMISSION_REQUIRED/)

  const created = await prisma.$transaction(async tx => {
    await recordRunAdmission(tx, runId, true)
    return tx.queueJob.create({ data: { topic: 'run.execute', payload } })
  })
  assert.equal(created.runId, runId)
})

runDatabaseTest('the first Stop on an active run gets its deadline from the database clock', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  type Deadline = { deadline_ms: number | null }
  const deadlineIn = async (runId: string): Promise<number | null> =>
    (await prisma.$queryRaw<Deadline[]>(Prisma.sql`
      SELECT (extract(epoch FROM cancel_deadline_at - now()) * 1000)::float8 AS deadline_ms
      FROM runs WHERE id = ${runId}::uuid
    `))[0]!.deadline_ms

  const running = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 1, executorToken: randomUUID() })
  await prisma.run.update({ where: { id: running }, data: { cancelRequestedAt: new Date() } })
  const first = await deadlineIn(running)
  assert.ok(first !== null && first > RUN_STOP_DEADLINE_MS - 5_000 && first <= RUN_STOP_DEADLINE_MS, `${first}`)
  // A second Stop never extends the first deadline.
  await prisma.$executeRaw(Prisma.sql`UPDATE runs SET cancel_deadline_at = now() - interval '1 second'
    WHERE id = ${running}::uuid`)
  await prisma.run.update({ where: { id: running }, data: { cancelRequestedAt: new Date() } })
  assert.ok((await deadlineIn(running))! < 0)

  // An explicit deadline is kept; an ended run gets none.
  const explicit = await createRun(prisma, seed, { status: 'pending' })
  await prisma.$executeRaw(Prisma.sql`UPDATE runs SET cancel_requested_at = now(),
    cancel_deadline_at = now() + interval '10 minutes' WHERE id = ${explicit}::uuid`)
  assert.ok((await deadlineIn(explicit))! > 9 * 60_000)
  const ended = await createRun(prisma, seed, { status: 'pending' })
  await prisma.run.update({ where: { id: ended }, data: { status: 'cancelled', cancelRequestedAt: new Date() } })
  assert.equal(await deadlineIn(ended), null)
})

const seedTaskSetAttempt = async (
  prisma: PrismaClient, seed: LivenessSeed, t: test.TestContext,
) => {
  const thread = await prisma.thread.findUniqueOrThrow({ where: { id: seed.threadId }, include: { channel: true } })
  const teamId = thread.channel.teamId!
  const owner = await prisma.user.create({ data: { displayName: 'Liveness owner', email: `${randomUUID()}@example.test` } })
  t.after(async () => {
    await prisma.user.delete({ where: { id: owner.id } })
    await prisma.$disconnect()
  })
  const launchOrigin = {
    actor: { actorType: 'user', actorId: owner.id },
    tenant: { organizationId: seed.organizationId, teamId },
    actionContext: { requestId: randomUUID() },
  }
  const set = await prisma.taskSet.create({ data: {
    organizationId: seed.organizationId, ownerUserId: owner.id, executionAgentId: seed.agentId,
    executionThreadId: seed.threadId, name: 'Liveness', objective: 'o', instructions: 'i', processor: {},
    capacityKey: `liveness-${randomUUID()}`, output: {}, launchOrigin, disclosure: {},
  } })
  const item = await prisma.taskSetItem.create({ data: {
    taskSetId: set.id, sequence: 1, clientKey: 'one', prompt: 'p', input: {}, disclosure: {},
  } })
  return prisma.$transaction(async tx => {
    const delivery = await seedExplicitStartDelivery(tx, {
      agentId: seed.agentId, userId: owner.id, organizationId: seed.organizationId, teamId,
      kind: 'task_set_start', subjectId: set.id,
    })
    const run = await tx.run.create({ data: {
      agentId: seed.agentId, threadId: seed.threadId, status: 'pending',
      taskSetControllerDeliveryId: delivery.triggerDeliveryId,
    } })
    await recordRunAdmission(tx, run.id, true, 'task_set_attempt', item.id)
    return tx.taskSetAttempt.create({ data: {
      itemId: item.id, number: 1, runId: run.id, taskId: randomUUID(),
    } })
  })
}
