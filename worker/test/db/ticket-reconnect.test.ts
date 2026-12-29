import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { LOCAL_CLI_RECONNECTED_BEFORE_PICKUP } from '@nessie/runtime'
import { ensureTicketWorkCheckBack } from '@nessie/team-admin'

import { sweepDueAgentReminders } from '../../src/control/agent-reminder-fire.js'
import { LocalInferenceDispatchError } from '../../src/run/execute/local-inference-dispatch-error.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { runDatabaseTest } from './support.js'
import { drainTicketJobs, move, newTask, seedTicketWork } from './ticket-work-fixture.js'

runDatabaseTest('an undelivered CLI prompt wakes one fresh authorized ticket check without replay', async t => {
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
