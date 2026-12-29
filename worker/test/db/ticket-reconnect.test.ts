import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { LOCAL_CLI_RECONNECTED_BEFORE_PICKUP } from '@nessie/runtime'
import { ensureTicketWorkCheckBack, setAgentReminder } from '@nessie/team-admin'

import { sweepDueAgentReminders } from '../../src/control/agent-reminder-fire.js'
import { LocalInferenceDispatchError } from '../../src/run/execute/local-inference-dispatch-error.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { runDatabaseTest } from './support.js'
import { drainTicketJobs, move, newTask, seedTicketWork } from './ticket-work-fixture.js'

async function fixture(t: TestContext) {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => {
    await prisma.localInferenceAttempt.deleteMany({ where: { organizationId: s.organizationId } })
    await s.cleanup()
    await prisma.$disconnect()
  })
  const task = await newTask(prisma, s)
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, new Set())
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { triggerId: s.triggerId, taskId: task.id } })
  const run = await prisma.run.findFirstOrThrow({ where: { ticketWorkId: work.id } })
  const now = new Date()
  const check = (runId: string | null) => ensureTicketWorkCheckBack(prisma, { workId: work.id, runId, now })
  const pending = () => prisma.agentReminder.findFirstOrThrow({ where: { workId: work.id, status: 'pending' } })
  const fail = async (runId: string) => {
    await prisma.run.update({ where: { id: runId }, data: { status: 'failed' } })
    return prisma.localInferenceAttempt.create({ data: {
      organizationId: s.organizationId, runId, hostId: randomUUID(), hostEpoch: 1, bindingId: randomUUID(),
      invocationId: randomUUID(), modelDigest: 'a'.repeat(64), runFence: randomUUID(), requestDigest: 'b'.repeat(64),
      deadlineAt: new Date(+now + 300_000), state: 'failed', terminalAt: now,
      failureReason: LOCAL_CLI_RECONNECTED_BEFORE_PICKUP,
    } })
  }

  return { prisma, s, work, task, run, now, check, pending, fail }
}

runDatabaseTest('an undelivered CLI prompt wakes one fresh authorized ticket check without replay', async t => {
  const { prisma, work, run, now, check, pending, fail } = await fixture(t)
  const error = new LocalInferenceDispatchError(LOCAL_CLI_RECONNECTED_BEFORE_PICKUP)
  assert.equal(error.retryable, false)
  assert.equal(error.notice, 'local_connection_lost')
  assert.ok(await check(null))
  const original = await pending()
  assert.ok(original.automaticCheck)
  const failed = await fail(run.id)
  const where = { id: failed.id }
  await prisma.localInferenceAttempt.update({ where, data: { leasedAt: now, acceptedAt: now } })
  assert.equal(await check(run.id), false)
  await prisma.localInferenceAttempt.update({ where, data: { leasedAt: null, acceptedAt: null } })
  await prisma.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: now } })
  assert.equal(await check(run.id), false)
  await prisma.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: null } })
  assert.equal(await check(randomUUID()), false)
  assert.deepEqual(await pending(), original)
  const raced = await Promise.all([check(run.id), check(null)])
  assert.equal(raced.filter(Boolean).length, 1)
  const due = await pending()
  assert.equal(due.id, original.id)
  assert.equal(due.automaticCheck, false, 'healthy T3 activity cannot defer the recovery check')
  assert.equal(due.createdByRunId, run.id)
  assert.equal(+due.dueAt - +now, 60_000)
  assert.equal(await check(run.id), false)
  const fire = () => sweepDueAgentReminders(prisma, { limit: 20, now: new Date(+due.dueAt + 1),
    humanAuthorityAdmission: localFixtureAdmission(prisma) })
  await fire()
  await fire()
  const fresh = await prisma.run.findMany({ where: { ticketWorkId: work.id, status: 'pending' } })
  assert.equal(fresh.length, 1)
  assert.notEqual(fresh[0]!.id, run.id)
  assert.equal((await prisma.localInferenceAttempt.findUniqueOrThrow({ where })).state, 'failed')
  assert.equal(await prisma.localInferenceAttempt.count({ where: { runId: run.id } }), 1)
  await fail(fresh[0]!.id)
  assert.ok(await check(fresh[0]!.id))
  assert.ok((await pending()).automaticCheck, 'a second failure returns to the hourly check')
})

runDatabaseTest('a reconnect respects every hold, a stopped run and the pickup window', async t => {
  const { prisma, s, work, task, run, now, check, pending, fail } = await fixture(t)
  assert.ok(await check(null))
  const before = await pending()
  const failed = await fail(run.id)
  const where = { id: work.id }
  const held = async () => {
    assert.equal(await check(run.id), false)
    assert.deepEqual(await pending(), before)
  }
  await prisma.agentTicketWork.update({ where, data: { status: 'parked' } })
  await held()
  const hold = { userId: s.editorId, commentId: randomUUID(), at: now.toISOString() }
  await prisma.agentTicketWork.update({ where, data: { status: 'active', deliveryReceipt: { hold } } })
  await held()
  await prisma.agentTicketWork.update({ where, data: { deliveryReceipt: Prisma.DbNull } })
  await prisma.task.update({ where: { id: task.id }, data: { status: 'awaiting_approval' } })
  await held()
  await prisma.task.update({ where: { id: task.id }, data: { status: 'in_progress' } })
  for (const reason of ['user_pause', 'blocked']) {
    const goalMetadata = {
      revisions: [{ revision: 1, spec: { schemaVersion: 1, objective: 'Check current approval status',
        criteria: [{ id: 'status', requirement: 'Read the review', required: true }] },
        bytes: 'Review', sha256: 'a'.repeat(64), admittedAt: now.toISOString(), authorizedByUserId: s.editorId,
        sourceLineage: { sourceRunId: run.id, sourceMessageId: randomUUID(), basis: [], privateSources: [] } }],
      suspension: { reason, detail: 'Wait for review' }, pausedAt: reason === 'user_pause' ? now.toISOString() : null,
      cursor: 0, noProgressTurns: 0, settledRunIds: [], evidence: [], budgetRootRunId: run.id,
    }
    await prisma.agentTicketWork.update({ where, data: { goalMetadata } })
    await held()
  }
  await prisma.agentTicketWork.update({ where, data: { goalMetadata: Prisma.DbNull } })
  await prisma.run.update({ where: { id: run.id }, data: { cancelRequestedAt: now } })
  await held()
  await prisma.run.update({ where: { id: run.id }, data: { cancelRequestedAt: null } })
  await prisma.localInferenceAttempt.update({ where: { id: failed.id },
    data: { terminalAt: new Date(+now - 300_001) } })
  await held()
  await prisma.localInferenceAttempt.update({ where: { id: failed.id }, data: { terminalAt: now } })
  const earlier = new Date(+now + 20_000)
  await prisma.agentReminder.update({ where: { id: before.id }, data: { dueAt: earlier } })
  assert.ok(await check(run.id))
  assert.deepEqual((await pending()).dueAt, earlier)
})

runDatabaseTest('a fresh recovery reminder is idempotent even after the worker restarts', async t => {
  const { work, run, now, check, pending, fail } = await fixture(t)
  await fail(run.id)
  assert.equal(await check(null), true)
  const due = await pending()
  assert.equal(due.workId, work.id)
  assert.equal(due.createdByRunId, run.id)
  assert.equal(+due.dueAt - +now, 60_000)
  assert.equal(due.automaticCheck, false)
  assert.equal(await check(run.id), false)
  assert.deepEqual(await pending(), due)
})

runDatabaseTest('an explicit check stays put and cancelling it does not silence a later run', async t => {
  const { prisma, work, run, now, check, pending, fail } = await fixture(t)
  await setAgentReminder(prisma, { agentId: work.agentId, threadId: work.threadId, workId: work.id,
    runId: run.id, now, minutes: 15, note: 'Wait for the operator' })
  const explicit = await pending()
  assert.equal(explicit.automaticCheck, false)
  await fail(run.id)
  assert.equal(await check(run.id), false)
  assert.deepEqual(await pending(), explicit)
  await prisma.agentReminder.update({ where: { id: explicit.id },
    data: { status: 'cancelled', cancelledReason: 'person' } })
  assert.equal(await check(null), false)
  assert.equal(await check(run.id), false)
  const later = await prisma.run.create({ data: { threadId: work.threadId, ticketWorkId: work.id, agentId: work.agentId,
    status: 'completed', createdAt: new Date(+now + 2_000) } })
  assert.ok(await check(later.id))
  const hourly = await pending()
  assert.ok(hourly.automaticCheck)
  assert.equal(hourly.createdByRunId, later.id)
})
