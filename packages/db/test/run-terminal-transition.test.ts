import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, type PrismaClient } from '@prisma/client'
import { RUN_TERMINAL_FOLLOWUP_TOPIC, runTerminalFollowupKey } from '@nessie/schemas'

import { recordRunAdmission } from '../src/independent-run-admission.js'
import { transitionRunTerminal, type RunTerminalTransitionInput } from '../src/run-terminal.js'
import {
  barrierClient,
  createJob,
  createRun,
  holdTransaction,
  seedLiveness,
  waitUntilBlockedBy,
} from './run-liveness-fixture.js'

// The one terminal transition (docs/plans/2026-10-12-run-liveness-and-ownership.md,
// I2, I3): its guards, its fixed precedence, and that a loser writes nothing —
// no status, no follow-up.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Ended = {
  executor_token: string | null
  finished: boolean
  followup: unknown
  followup_topic: string | null
  status: string
  wait_kind: string | null
}

const readEnded = async (prisma: PrismaClient, runId: string): Promise<Ended> =>
  (await prisma.$queryRaw<Ended[]>(Prisma.sql`
    SELECT r.status::text AS status, r.executor_token::text AS executor_token, r.wait_kind,
      r.finished_at IS NOT NULL AS finished, j.payload AS followup, j.topic AS followup_topic
    FROM runs r
    LEFT JOIN queue_jobs j ON j.idempotency_key = ${runTerminalFollowupKey(runId)}
    WHERE r.id = ${runId}::uuid
  `))[0]!

const end = (prisma: PrismaClient, input: RunTerminalTransitionInput) =>
  prisma.$transaction((tx) => transitionRunTerminal(tx, input))

runDatabaseTest('the executor guard ends only the run its token holds, and leaves one follow-up', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const token = randomUUID()
  const runId = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 1, executorToken: token })

  assert.deepEqual(await end(prisma, { runId, outcome: 'failed', notice: { kind: 'notice', key: 'transient' },
    guard: { kind: 'executor', token: randomUUID() } }), { status: 'running', won: false })
  assert.deepEqual(await readEnded(prisma, runId), { executor_token: token, finished: false, followup: null,
    followup_topic: null, status: 'running', wait_kind: null })

  assert.deepEqual(await end(prisma, { runId, outcome: 'completed', notice: { kind: 'quiet', reason: 'answered' },
    guard: { kind: 'executor', token } }),
  { notice: { kind: 'quiet', reason: 'answered' }, outcome: 'completed', priorStatus: 'running', won: true })
  assert.deepEqual(await readEnded(prisma, runId), {
    executor_token: null, finished: true, followup_topic: RUN_TERMINAL_FOLLOWUP_TOPIC, status: 'completed',
    wait_kind: null,
    followup: { notice: { kind: 'quiet', reason: 'answered' }, outcome: 'completed', priorStatus: 'running', runId },
  })

  // Ended once: a later failure loses and writes nothing.
  assert.deepEqual(await end(prisma, { runId, outcome: 'failed', notice: { kind: 'notice', key: 'transient' },
    guard: { kind: 'executor', token } }), { status: 'completed', won: false })
  assert.equal((await readEnded(prisma, runId)).status, 'completed')
})

runDatabaseTest('an explicit Stop beats a failure, never a completion', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })

  const failing = randomUUID()
  const failed = await createRun(prisma, seed,
    { status: 'running', heartbeatAgoSeconds: 1, executorToken: failing, cancelRequested: true })
  assert.deepEqual(await end(prisma, { runId: failed, outcome: 'failed', notice: { kind: 'notice', key: 'timeout' },
    guard: { kind: 'executor', token: failing } }),
  { notice: { kind: 'notice', key: 'cancelled' }, outcome: 'cancelled', priorStatus: 'running', won: true })
  assert.deepEqual((await readEnded(prisma, failed)).followup, {
    notice: { kind: 'notice', key: 'cancelled' }, outcome: 'cancelled', priorStatus: 'running', runId: failed,
  })

  // A delivery record stays a delivery record: only a notice is reworded.
  const unattended = await createRun(prisma, seed, { status: 'pending', cancelRequested: true })
  assert.deepEqual(await end(prisma, { runId: unattended, outcome: 'failed', notice: { kind: 'delivery_record' },
    guard: { kind: 'recovery', predicate: 'no_live_executor' } }),
  { notice: { kind: 'delivery_record' }, outcome: 'cancelled', priorStatus: 'pending', won: true })

  const answering = randomUUID()
  const answered = await createRun(prisma, seed,
    { status: 'running', heartbeatAgoSeconds: 1, executorToken: answering, cancelRequested: true })
  assert.deepEqual(await end(prisma, { runId: answered, outcome: 'completed', notice: { kind: 'quiet', reason: 'answered' },
    guard: { kind: 'executor', token: answering } }),
  { notice: { kind: 'quiet', reason: 'answered' }, outcome: 'completed', priorStatus: 'running', won: true })
})

runDatabaseTest('recovery guards end a run only when their predicate holds', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const stop = { notice: { kind: 'notice', key: 'cancelled' }, outcome: 'cancelled' } as const

  // no_live_executor: a redelivered job's pre-claim ending must not touch a run
  // a live executor still holds.
  const held = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 10, executorToken: randomUUID() })
  assert.equal((await end(prisma, { ...stop, runId: held,
    guard: { kind: 'recovery', predicate: 'no_live_executor' } })).won, false)
  const silent = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 300, executorToken: randomUUID() })
  assert.equal((await end(prisma, { ...stop, runId: silent,
    guard: { kind: 'recovery', predicate: 'no_live_executor' } })).won, true)
  const queued = await createRun(prisma, seed, { status: 'pending' })
  assert.equal((await end(prisma, { ...stop, runId: queued,
    guard: { kind: 'recovery', predicate: 'no_live_executor' } })).won, true)
  const parked = await createRun(prisma, seed, { status: 'waiting_input', waitKind: 'card' })
  assert.equal((await end(prisma, { ...stop, runId: parked,
    guard: { kind: 'recovery', predicate: 'no_live_executor' } })).won, false)

  // cancel_deadline_passed: ends a run with a fresh heartbeat once its Stop deadline is past.
  const wedged = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 1,
    executorToken: randomUUID(), cancelRequested: true, cancelDeadlineInSeconds: -5 })
  assert.equal((await end(prisma, { ...stop, runId: wedged,
    guard: { kind: 'recovery', predicate: 'cancel_deadline_passed' } })).won, true)
  const stopping = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 1,
    executorToken: randomUUID(), cancelRequested: true, cancelDeadlineInSeconds: 30 })
  assert.equal((await end(prisma, { ...stop, runId: stopping,
    guard: { kind: 'recovery', predicate: 'cancel_deadline_passed' } })).won, false)

  // orphaned: the state table finds no recovery path.
  const failure = { notice: { kind: 'notice', key: 'transient' }, outcome: 'failed' } as const
  const linked = await createRun(prisma, seed, { status: 'pending' })
  await createJob(prisma, seed, linked, { status: 'pending' })
  assert.equal((await end(prisma, { ...failure, runId: linked,
    guard: { kind: 'recovery', predicate: 'orphaned' } })).won, false)
  const deadLettered = await createRun(prisma, seed, { status: 'pending' })
  await createJob(prisma, seed, deadLettered, { status: 'dead', attempt: 3 })
  assert.deepEqual(await end(prisma, { ...failure, runId: deadLettered,
    guard: { kind: 'recovery', predicate: 'orphaned' } }),
  { notice: failure.notice, outcome: 'failed', priorStatus: 'pending', won: true })
})

runDatabaseTest('the waiting guard ends only the suspension it names', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const expire = { notice: { kind: 'notice', key: 'cancelled' }, outcome: 'cancelled' } as const
  const ref = randomUUID()
  const runId = await createRun(prisma, seed,
    { status: 'waiting_approval', waitKind: 'approval', waitRef: ref, waitExpiresInSeconds: -1 })

  assert.equal((await end(prisma, { ...expire, runId,
    guard: { kind: 'waiting', status: 'waiting_input' } })).won, false)
  assert.equal((await end(prisma, { ...expire, runId,
    guard: { kind: 'waiting', status: 'waiting_approval', waitRef: randomUUID() } })).won, false)
  assert.equal((await end(prisma, { ...expire, runId,
    guard: { kind: 'waiting', status: 'waiting_approval', waitRef: ref } })).won, true)
  // The closed wait leaves the run: nothing reads an ended run's continuation.
  assert.equal((await readEnded(prisma, runId)).wait_kind, null)
})

runDatabaseTest('the transition refuses to run outside a transaction', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const runId = await createRun(prisma, seed, { status: 'pending' })
  await assert.rejects(transitionRunTerminal(prisma, { runId, outcome: 'cancelled',
    notice: { kind: 'quiet', reason: 'agent_deleted' }, guard: { kind: 'recovery', predicate: 'no_live_executor' } }),
  /inside the caller's transaction/)
  assert.equal((await readEnded(prisma, runId)).status, 'pending')
})

runDatabaseTest('a completion committed first beats a late Stop held behind it', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const token = randomUUID()
  const runId = await createRun(prisma, seed, { status: 'running', heartbeatAgoSeconds: 1, executorToken: token,
    cancelRequested: true, cancelDeadlineInSeconds: -1 })

  const holder = await holdTransaction(prisma, async (tx) => {
    const won = await transitionRunTerminal(tx, { runId, outcome: 'completed',
      notice: { kind: 'quiet', reason: 'answered' }, guard: { kind: 'executor', token } })
    assert.equal(won.won, true)
  })
  const watchdog = end(prisma, { runId, outcome: 'cancelled', notice: { kind: 'notice', key: 'cancelled' },
    guard: { kind: 'recovery', predicate: 'cancel_deadline_passed' } })
  await waitUntilBlockedBy(prisma, holder.pid)
  await holder.release()

  assert.deepEqual(await watchdog, { status: 'completed', won: false })
  assert.equal((await readEnded(prisma, runId)).status, 'completed')
})

runDatabaseTest('a recovery queued behind a fresh enqueue sees the new job and leaves the run alone', async (t) => {
  const prisma = barrierClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const runId = await createRun(prisma, seed, { status: 'pending' })
  await createJob(prisma, seed, runId, { status: 'dead', attempt: 3 })

  // A writer making the run recoverable holds the run row while it commits.
  const holder = await holdTransaction(prisma, async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM runs WHERE id = ${runId}::uuid FOR KEY SHARE`)
    await recordRunAdmission(tx, runId, true)
    await tx.$queryRaw(Prisma.sql`
      INSERT INTO queue_jobs (topic, payload, status, attempt, max_attempts, enqueued_at)
      VALUES ('run.execute', ${JSON.stringify({ runId, threadId: seed.threadId, agentId: seed.agentId })}::jsonb,
        'pending', 0, 3, now())
      RETURNING id
    `)
  })
  const recovery = end(prisma, { runId, outcome: 'failed', notice: { kind: 'notice', key: 'transient' },
    guard: { kind: 'recovery', predicate: 'orphaned' } })
  await waitUntilBlockedBy(prisma, holder.pid)
  await holder.release()

  assert.deepEqual(await recovery, { status: 'pending', won: false })
  assert.equal((await readEnded(prisma, runId)).status, 'pending')
})
