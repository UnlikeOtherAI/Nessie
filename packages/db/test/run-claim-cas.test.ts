import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma } from '@prisma/client'

import { claimRunExecution } from '../src/run-claim.js'
import { barrierClient, createRun, holdTransaction, seedLiveness, waitUntilBlockedBy } from './run-liveness-fixture.js'

// The executor claim is a compare-and-set (docs/plans/2026-10-12-run-liveness-and-ownership.md,
// D0, R8). The statement it replaced decided on a snapshot of the run taken
// before it waited for the row lock, so a run cancelled or claimed while it
// waited was claimed again. Each race below holds one writer at the row lock
// and proves the claim is queued behind it before letting it go.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type RunRow = { executor_token: string | null; status: string }

const readRun = async (prisma: ReturnType<typeof barrierClient>, runId: string): Promise<RunRow> =>
  (await prisma.$queryRaw<RunRow[]>(Prisma.sql`
    SELECT status::text AS status, executor_token::text AS executor_token FROM runs WHERE id = ${runId}::uuid
  `))[0]!

runDatabaseTest('takeover keeps an older worker’s pickup and refreshes only the attempt clock', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })

  const id = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 180, executorToken: randomUUID() })
  const original = new Date('2026-05-01T12:34:56.789Z')
  await prisma.run.update({ where: { id }, data: { startedAt: original } })
  assert.equal((await claimRunExecution(prisma, id, randomUUID())).claimed, true)
  const run = await prisma.run.findUniqueOrThrow({ where: { id }, select: { firstClaimedAt: true, startedAt: true } })
  assert.deepEqual(run.firstClaimedAt, original)
  assert.notDeepEqual(run.startedAt, original)
})

runDatabaseTest('only a matching setup hand-back with no working view permits fresh setup', async t => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const startedAt = new Date('2026-05-01T12:34:56.789Z')
  for (const condition of ['absent', 'older', 'view', 'revision', 'matching']) {
    const id = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 180 })
    await prisma.run.update({ where: { id }, data: {
      startedAt,
      setupRetryAt: condition === 'absent' ? null : condition === 'older' ? new Date(startedAt.getTime() - 1) : startedAt,
      ...(condition === 'view' ? { contextView: { revision: 1 } } : {}),
      contextViewRevision: condition === 'revision' ? 1 : 0,
    } })
    const result = await claimRunExecution(prisma, id, randomUUID())
    assert.ok(result.claimed)
    assert.equal(result.retrySetup, condition === 'matching' ? true : undefined, condition)
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id } })).setupRetryAt, null)
  }
})

runDatabaseTest('claims a pending run, takes a silent one over, and refuses every other state', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })

  const pending = await createRun(prisma, seed, { status: 'pending' })
  const token = randomUUID()
  assert.deepEqual(await claimRunExecution(prisma, pending, token),
    { cancelRequested: false, claimed: true, priorStatus: 'pending' })
  assert.deepEqual(await readRun(prisma, pending), { executor_token: token, status: 'running' })

  const live = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 20, executorToken: randomUUID() })
  assert.deepEqual(await claimRunExecution(prisma, live, randomUUID()),
    { claimed: false, priorStatus: 'running', reason: 'not_claimable' })

  const silent = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 180, executorToken: randomUUID() })
  assert.deepEqual(await claimRunExecution(prisma, silent, randomUUID()),
    { cancelRequested: false, claimed: true, priorStatus: 'running' })

  const handedBack = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: null })
  assert.equal((await claimRunExecution(prisma, handedBack, randomUUID())).claimed, true)

  for (const status of ['waiting_approval', 'waiting_input', 'completed', 'failed', 'cancelled'] as const) {
    const run = await createRun(prisma, seed, { status })
    assert.deepEqual(await claimRunExecution(prisma, run, randomUUID()),
      { claimed: false, priorStatus: status, reason: 'not_claimable' }, status)
    assert.equal((await readRun(prisma, run)).status, status)
  }
  assert.deepEqual(await claimRunExecution(prisma, randomUUID(), randomUUID()),
    { claimed: false, priorStatus: null, reason: 'not_claimable' })
})

runDatabaseTest('a claimable run whose Stop was requested is refused, or admitted only on request', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })

  const stopped = await createRun(prisma, seed, { status: 'pending', cancelRequested: true })
  assert.deepEqual(await claimRunExecution(prisma, stopped, randomUUID()),
    { claimed: false, priorStatus: 'pending', reason: 'cancel_requested' })
  assert.deepEqual(await readRun(prisma, stopped), { executor_token: null, status: 'pending' })

  const silent = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 600, cancelRequested: true })
  assert.deepEqual(await claimRunExecution(prisma, silent, randomUUID()),
    { claimed: false, priorStatus: 'running', reason: 'cancel_requested' })

  // A live executor still holds it: that is not a claimable Stop, it is a held run.
  const held = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 5, cancelRequested: true })
  assert.deepEqual(await claimRunExecution(prisma, held, randomUUID()),
    { claimed: false, priorStatus: 'running', reason: 'not_claimable' })

  const token = randomUUID()
  assert.deepEqual(await claimRunExecution(prisma, stopped, token, { cancelRequested: 'admit' }),
    { cancelRequested: true, claimed: true, priorStatus: 'pending' })
  assert.deepEqual(await readRun(prisma, stopped), { executor_token: token, status: 'running' })
})

runDatabaseTest('two claims queued on one run: exactly one wins', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const runId = await createRun(prisma, seed, { status: 'pending' })

  const firstToken = randomUUID()
  let first: Awaited<ReturnType<typeof claimRunExecution>> | null = null
  const holder = await holdTransaction(prisma, async (tx) => {
    first = await claimRunExecution(tx, runId, firstToken)
  })
  const second = claimRunExecution(prisma, runId, randomUUID())
  await waitUntilBlockedBy(prisma, holder.pid)
  await holder.release()

  assert.deepEqual(first, { cancelRequested: false, claimed: true, priorStatus: 'pending' })
  // The waiter re-read the row the first claim committed: running, under a
  // fresh heartbeat. Deciding on its pre-wait snapshot (`pending`) it claimed
  // the run a second time.
  assert.deepEqual(await second, { claimed: false, priorStatus: 'running', reason: 'not_claimable' })
  assert.deepEqual(await readRun(prisma, runId), { executor_token: firstToken, status: 'running' })
})

runDatabaseTest('a claim queued behind a cancellation does not resurrect the run', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const runId = await createRun(prisma, seed, { status: 'pending' })

  // The API's cancel of a queued run, held at its row lock.
  const holder = await holdTransaction(prisma, async (tx) => {
    await tx.$executeRaw(Prisma.sql`
      UPDATE runs SET status = 'cancelled', finished_at = now(), cancel_requested_at = now()
      WHERE id = ${runId}::uuid AND status = 'pending'
    `)
  })
  const claim = claimRunExecution(prisma, runId, randomUUID())
  await waitUntilBlockedBy(prisma, holder.pid)
  await holder.release()

  assert.deepEqual(await claim, { claimed: false, priorStatus: 'cancelled', reason: 'not_claimable' })
  assert.deepEqual(await readRun(prisma, runId), { executor_token: null, status: 'cancelled' })
})

runDatabaseTest('a takeover queued behind a Stop is refused as Stop-requested, never executed', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const silentToken = randomUUID()
  const runId = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 600, executorToken: silentToken })

  // The API's Stop of a running run, held at its row lock.
  const holder = await holdTransaction(prisma, async (tx) => {
    await tx.$executeRaw(Prisma.sql`UPDATE runs SET cancel_requested_at = now() WHERE id = ${runId}::uuid`)
  })
  const claim = claimRunExecution(prisma, runId, randomUUID())
  await waitUntilBlockedBy(prisma, holder.pid)
  await holder.release()

  assert.deepEqual(await claim, { claimed: false, priorStatus: 'running', reason: 'cancel_requested' })
  assert.deepEqual(await readRun(prisma, runId), { executor_token: silentToken, status: 'running' })
})
