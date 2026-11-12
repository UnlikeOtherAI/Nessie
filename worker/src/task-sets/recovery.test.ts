import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { seedTaskSetRecoveryFixture as seed } from './recovery-fixture.js'
import { claimTaskSetItem } from './admission.js'
import { taskSetJournalStep } from './journal.js'
import { changeTaskSetHealth, TaskSetBlocked, TaskSetWait } from './state.js'
import { claimRunForExecution, RunFencedError, withRunExecutorFence } from '../run/execute/lifecycle.js'
import { readRunAuthorityOrigin, validateRunExecutionOrigin } from '@nessie/db'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a fresh task-set attempt captures its launch actor and restart retains exactly that origin', async t => {
  const f = await seed(t)
  const set = await f.create()
  const claim = await claimTaskSetItem(f.prisma, set.id)
  assert.ok(claim && !('blocked' in claim))
  const input = { runId: claim.attempt.runId, organizationId: f.organization.id }
  const original = await readRunAuthorityOrigin(f.prisma, input)
  assert.ok(original)
  assert.equal(original.actor.actorId, f.user.id)
  assert.equal(original.tenant.teamId, f.team.id)
  assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: input.runId } })).authorityCapturePending, false)
  const restarted = await claimTaskSetItem(f.second, set.id)
  assert.ok(restarted && !('blocked' in restarted))
  assert.equal(restarted.attempt.runId, input.runId)
  assert.deepEqual(await readRunAuthorityOrigin(f.second, input), original)
  await assert.rejects(validateRunExecutionOrigin(f.prisma, input.runId,
    { ...f.actor, actor: { ...f.actor.actor, actorId: randomUUID() } }))
  await assert.rejects(validateRunExecutionOrigin(f.prisma, input.runId,
    { ...f.actor, tenant: { ...f.actor.tenant, teamId: randomUUID() as typeof f.actor.tenant.teamId } }))
})
databaseTest('two workers claim one sequential item; provider receipts replay and stale commits are fenced', async (t) => {
  const { prisma, second, create } = await seed(t)
  const set = await create()
  const claims = await Promise.all([prisma, second].map((client) => claimTaskSetItem(client, set.id)))
  const claim = claims[0]
  assert.ok(claim && !('blocked' in claim))
  assert.equal(await prisma.taskSetAttempt.count({ where: { itemId: claim.item.id } }), 1)
  assert.equal(claim.item.sequence, 1)
  const execution = await withRunExecutorFence(claim.attempt.runId,
    () => claimRunForExecution(prisma, claim.attempt.runId))
  assert.ok(execution.claimed)
  assert.equal((await claimRunForExecution(second, claim.attempt.runId)).claimed, false)
  let calls = 0
  const step = { prisma, claim, fence: execution.token, sequence: 0, request: { row: 1 }, recoverable: true,
    execute: async () => { calls += 1; return { answer: '完成' } } }
  assert.deepEqual(await taskSetJournalStep(step), { answer: '完成' })
  assert.deepEqual(await taskSetJournalStep({ ...step, prisma: second }), { answer: '完成' })
  assert.equal(calls, 1)
  await assert.rejects(taskSetJournalStep({ ...step, request: { row: 2 } }), TaskSetBlocked)
  await prisma.run.update({ where: { id: claim.attempt.runId }, data: {
    executorHeartbeatAt: new Date(Date.now() - 180_000),
  } })
  const takeover = await claimRunForExecution(second, claim.attempt.runId)
  assert.ok(takeover.claimed)
  await assert.rejects(taskSetJournalStep({ ...step, sequence: 1 }), RunFencedError)
  await taskSetJournalStep({ ...step, prisma: second, fence: takeover.token })
  assert.equal(calls, 1)
})

databaseTest('three slots allow three sets, never a fourth; a missing dependency cannot jump the cursor', async (t) => {
  const { prisma, create } = await seed(t)
  const capacityKey = randomUUID()
  const sets = await Promise.all(Array.from({ length: 4 }, () => create({ capacityKey, maxParallelRequests: 3 })))
  const outcomes = await Promise.allSettled(sets.map((set) => claimTaskSetItem(prisma, set.id)))
  assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 3)
  const waiting = outcomes.find((result) => result.status === 'rejected')
  assert.ok(waiting?.status === 'rejected' && waiting.reason instanceof TaskSetWait)
  const independent = await create()
  await prisma.taskSet.update({ where: { id: independent.id }, data: { nextSequence: 2 } })
  assert.deepEqual(await claimTaskSetItem(prisma, independent.id), { blocked: 'blocked_dependency' })
  assert.equal(await prisma.taskSetAttempt.count({ where: { item: { taskSetId: independent.id } } }), 0)
  assert.equal((await prisma.taskSet.findUniqueOrThrow({ where: { id: independent.id } })).nextSequence, 2)
})

databaseTest('a hosted request with a lost outcome blocks recovery; a local durable receipt can recover', async (t) => {
  const { prisma, create } = await seed(t)
  const claim = await claimTaskSetItem(prisma, (await create()).id)
  assert.ok(claim && !('blocked' in claim))
  const execution = await claimRunForExecution(prisma, claim.attempt.runId)
  assert.ok(execution.claimed)
  const step = { prisma, claim, fence: execution.token, sequence: 0, request: 'stable', recoverable: false,
    execute: async () => { throw new Error('connection ended before the receipt') } }
  await assert.rejects(taskSetJournalStep(step))
  await assert.rejects(taskSetJournalStep({ ...step, execute: async () => 'must not dispatch' }),
    (error: unknown) => error instanceof TaskSetBlocked && error.reason === 'processor_outcome_unknown')
  assert.equal(await taskSetJournalStep({ ...step, recoverable: true, execute: async () => 'durable receipt' }), 'durable receipt')
})

databaseTest('offline alerts wait thirty uninterrupted minutes and pause never reactivates a set', async (t) => {
  const { prisma, create, user } = await seed(t)
  const set = await create()
  const now = new Date()
  await changeTaskSetHealth(prisma, set.id, { reason: 'processor_offline', waiting: true, offline: true, now })
  assert.equal(await prisma.userAlert.count({ where: { taskSetId: set.id } }), 0)
  const later = new Date(now.getTime() + 31 * 60_000)
  for (let n = 0; n < 2; n++) await changeTaskSetHealth(prisma, set.id, {
    reason: 'processor_offline', waiting: true, offline: true, now: later,
  })
  assert.equal(await prisma.userAlert.count({ where: { taskSetId: set.id, userId: user.id } }), 1)
  await prisma.taskSet.update({ where: { id: set.id }, data: { status: 'paused', offlineSince: null } })
  await changeTaskSetHealth(prisma, set.id, { reason: 'processor_failed' })
  assert.equal((await prisma.taskSet.findUniqueOrThrow({ where: { id: set.id } })).status, 'paused')
  assert.equal(await claimTaskSetItem(prisma, set.id), null)
})
