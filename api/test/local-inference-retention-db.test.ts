import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import test, { type TestContext } from 'node:test'
import { PrismaClient, type RunStatus } from '@prisma/client'
import { recordRunAdmission } from '@nessie/db'
import { initialGoalBudget, lockRootInferenceReservationInTransaction } from '@nessie/team-admin'
import { sweepExpiredLocalInferenceTransport } from '../src/services/local-inference-transport-sweep.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
// A private future clock keeps these fixtures out of other real-clock maintenance sweeps.
const now = new Date(Date.now() + 7 * 24 * 60 * 60_000)
const old = new Date(now.getTime() - 4 * 60 * 60_000)

const fixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const writer = new PrismaClient()
  const probe = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: 'Local receipt retention ' + randomUUID() } })
  const project = await prisma.project.create({ data: { name: 'Retention', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 'Retention', projectId: project.id } })
  const channel = await prisma.channel.create({ data: { label: 'Retention', slug: 'retention',
    organizationId: org.id, projectId: project.id, teamId: team.id } })
  const agent = await prisma.agent.create({ data: { name: 'Retention', organizationId: org.id,
    projectId: project.id, teamId: team.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id,
    status: 'completed', createdAt: old, finishedAt: old, goalBudgetState: initialGoalBudget() } })
  await prisma.run.update({ where: { id: run.id }, data: { goalBudgetRootRunId: run.id } })
  const runIds = [run.id]
  t.after(async () => {
    await prisma.localInferenceAttempt.deleteMany({ where: { runId: { in: runIds } } })
    await prisma.queueJob.deleteMany({ where: { runId: { in: runIds } } })
    await prisma.runInvocation.deleteMany({ where: { runId: { in: runIds } } })
    await prisma.organization.delete({ where: { id: org.id } })
    await Promise.all([prisma.$disconnect(), writer.$disconnect(), probe.$disconnect()])
  })
  const attempt = (runId = run.id) => prisma.localInferenceAttempt.create({ data: {
    id: randomUUID(), invocationId: randomUUID(), organizationId: org.id, runId,
    hostId: randomUUID(), bindingId: randomUUID(), runFence: randomUUID(), hostEpoch: 1,
    modelDigest: 'a'.repeat(64), requestDigest: 'b'.repeat(64), resultDigest: 'c'.repeat(64), state: 'completed',
    createdAt: old, deadlineAt: new Date(old.getTime() + 24 * 60 * 60_000), terminalAt: old, acceptedAt: old,
    encryptedRequest: Buffer.from('opaque request'), encryptedResult: Buffer.from('opaque response'),
  } })
  const sweep = (runId = run.id) => sweepExpiredLocalInferenceTransport(prisma, now, { runId })
  return { prisma, writer, probe, run, runIds, attempt, sweep, agent, thread }
}

for (const status of ['pending', 'running', 'waiting_approval', 'waiting_input'] satisfies RunStatus[]) {
  databaseTest('receipt retention outlives the transport hour for ' + status + ' work', async t => {
    const f = await fixture(t), receipt = await f.attempt()
    await f.prisma.run.update({ where: { id: f.run.id }, data: { status } })
    await f.sweep()
    assert.deepEqual((await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: receipt.id } }))
      .encryptedResult, receipt.encryptedResult)
  })
}

databaseTest('closed work keeps receipts for an hour after closure, then retires only its own scope', async t => {
  const f = await fixture(t), receipt = await f.attempt()
  const foreignRunId = randomUUID()
  f.runIds.push(foreignRunId)
  const unrelated = await f.attempt(foreignRunId)
  await f.prisma.run.update({ where: { id: f.run.id }, data: { finishedAt: new Date(now.getTime() - 30 * 60_000) } })
  await f.sweep()
  assert.ok(await f.prisma.localInferenceAttempt.findUnique({ where: { id: receipt.id } }))
  await f.prisma.run.update({ where: { id: f.run.id }, data: { finishedAt: old } })
  await f.sweep()
  assert.equal(await f.prisma.localInferenceAttempt.findUnique({ where: { id: receipt.id } }), null)
  assert.ok(await f.prisma.localInferenceAttempt.findUnique({ where: { id: unrelated.id } }))
  await f.sweep(foreignRunId)
  assert.equal(await f.prisma.localInferenceAttempt.findUnique({ where: { id: unrelated.id } }), null)
})

for (const evidence of ['legacy_budget', 'invocation', 'pending_job', 'processing_job'] as const) {
  databaseTest('a failed run retains recovery evidence for ' + evidence, async t => {
    const f = await fixture(t), receipt = await f.attempt()
    await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'failed' } })
    if (evidence === 'legacy_budget') {
      await f.prisma.run.update({ where: { id: f.run.id }, data: { goalBudgetState: {
        ...initialGoalBudget(), reservations: [{ invocationId: 'historical-inference', state: 'unknown',
          tokens: 0, calls: 1, toolCalls: 0, activeMs: 0, unboundedTokens: true, unboundedActiveMs: true }],
      } } })
    } else if (evidence === 'invocation') {
      await f.prisma.runInvocation.create({ data: { id: 'inference:' + f.run.id + ':' + randomUUID(),
        runId: f.run.id, rootRunId: f.run.id, kind: 'inference', state: 'closed_unknown',
        closedReason: 'owner_lease_expired', executorToken: randomUUID(), settledAt: old, reservedCalls: 1 } })
    } else {
      await f.prisma.$transaction(async tx => {
        await recordRunAdmission(tx, f.run.id, false)
        await tx.queueJob.create({ data: {
          topic: 'run.execute', payload: { runId: f.run.id, agentId: f.run.agentId, threadId: f.run.threadId },
          status: evidence === 'pending_job' ? 'pending' : 'processing', enqueuedAt: old,
          startedAt: evidence === 'processing_job' ? old : null, lockedUntil: new Date(now.getTime() + 60 * 60_000),
        } })
      })
    }
    await f.sweep()
    assert.ok(await f.prisma.localInferenceAttempt.findUnique({ where: { id: receipt.id } }))
    await f.prisma.run.update({ where: { id: f.run.id }, data: { goalBudgetState: initialGoalBudget() } })
    await f.prisma.runInvocation.deleteMany({ where: { runId: f.run.id } })
    await f.prisma.queueJob.updateMany({ where: { runId: f.run.id }, data: { status: 'done' } })
    await f.sweep()
    assert.equal(await f.prisma.localInferenceAttempt.findUnique({ where: { id: receipt.id } }), null)
  })
}

databaseTest('a closed child retains its response while its original root is working', async t => {
  const f = await fixture(t)
  const child = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
    status: 'completed', createdAt: old, finishedAt: old, goalBudgetRootRunId: f.run.id } })
  f.runIds.push(child.id)
  const receipt = await f.attempt(child.id)
  await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'running', finishedAt: null } })
  await f.sweep(child.id)
  assert.ok(await f.prisma.localInferenceAttempt.findUnique({ where: { id: receipt.id } }))
})

databaseTest('retirement rechecks a concurrent resume after the original accounting lock', async t => {
  const f = await fixture(t), receipt = await f.attempt()
  let release!: () => void, locked!: () => void, writerPid = 0
  const releaseCommit = new Promise<void>(resolve => { release = resolve })
  const acquired = new Promise<void>(resolve => { locked = resolve })
  const resumed = f.writer.$transaction(async tx => {
    writerPid = (await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`)[0]!.pid
    await lockRootInferenceReservationInTransaction(tx, f.run.id)
    await tx.run.update({ where: { id: f.run.id }, data: { status: 'running', finishedAt: null } })
    locked()
    await releaseCommit
  }, { timeout: 15000 })
  await acquired
  const sweeping = f.sweep()
  let blocked = false
  try {
    for (let check = 0; check < 200; check++) {
      blocked = (await f.probe.$queryRaw<Array<{ blocked: boolean }>>`SELECT EXISTS (
        SELECT 1 FROM pg_stat_activity WHERE ${writerPid} = ANY(pg_blocking_pids(pid))) AS blocked`)[0]!.blocked
      if (blocked) break
      await delay(10)
    }
  } finally { release() }
  await resumed
  await sweeping
  assert.equal(blocked, true, 'the sweep actually overlaps the resume and waits on its accounting lock')
  assert.ok(await f.prisma.localInferenceAttempt.findUnique({ where: { id: receipt.id } }))
})

databaseTest('closed pre-accounting runs retire without fabricating a budget', async t => {
  const f = await fixture(t), receipt = await f.attempt()
  await f.prisma.$executeRaw`UPDATE runs SET goal_budget_state = NULL WHERE id = ${f.run.id}::uuid`
  await f.sweep()
  assert.equal(await f.prisma.localInferenceAttempt.findUnique({ where: { id: receipt.id } }), null)
  assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: f.run.id } })).goalBudgetState, null)
})

databaseTest('retirement locks closed goal scope without requiring a deleted goal owner', async t => {
  const f = await fixture(t), receipt = await f.attempt()
  await f.prisma.run.update({ where: { id: f.run.id }, data: {
    goalOwnerKind: 'outcome_job', goalOwnerId: randomUUID(),
  } })
  const original = (await f.prisma.run.findUniqueOrThrow({ where: { id: f.run.id } })).goalBudgetState
  await f.sweep()
  assert.equal(await f.prisma.localInferenceAttempt.findUnique({ where: { id: receipt.id } }), null)
  assert.deepEqual((await f.prisma.run.findUniqueOrThrow({ where: { id: f.run.id } })).goalBudgetState, original)
})
