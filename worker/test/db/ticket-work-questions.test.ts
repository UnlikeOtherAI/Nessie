import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { createTaskComment } from '@nessie/team-admin'

import { runTicketWorkSweep } from '../../src/control/ticket-work-sweep.js'
import { runTicketCommentAddTool } from '../../src/run/pa-tools/ticket-comments.js'
import { runDatabaseTest } from './support.js'
import {
  drainTicketJobs,
  finishRuns,
  move,
  newTask,
  seedTicketWork,
  SESSION,
  ticketWorkToolContext,
  type TicketWorkSeed,
} from './ticket-work-fixture.js'

// A human answer closes the question in its own transaction. A board editor's
// answer wakes the work even when its trigger does not follow comments; a
// ticket owner without board access can answer but cannot start another run.

const MINUTE = 60_000

const startWork = async (prisma: PrismaClient, s: TicketWorkSeed, seen: Set<string>) => {
  const task = await newTask(prisma, s)
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, seen)
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { triggerId: s.triggerId, taskId: task.id } })
  await finishRuns(prisma, work.threadId)
  return { task, work }
}

const ask = async (prisma: PrismaClient, s: TicketWorkSeed, work: { id: string; threadId: string }, taskId: string) => {
  await runTicketCommentAddTool(ticketWorkToolContext(prisma, s, work), {
    ticketId: taskId, body: 'Should the redirect keep the query string?', awaitsAnswer: true,
  })
  const asked = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
  assert.ok(asked.awaitingAnswerAt, 'the question is open')
  assert.equal(asked.clockStartedAt, null, 'and the clock paused')
  return asked
}

const commentAs = (prisma: PrismaClient, s: TicketWorkSeed, taskId: string, userId: string, body: string) =>
  createTaskComment(
    prisma,
    { organizationId: s.organizationId, teamId: s.teamId, userId, isOrganizationAdmin: false, origin: SESSION },
    { taskId, body },
  )

runDatabaseTest('a board editor\'s answer wakes the work even when its trigger does not follow comments', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma, { followKinds: ['moved'], machineAccess: true })
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const seen = new Set<string>()
  const { task, work } = await startWork(prisma, s, seen)
  const asked = await ask(prisma, s, work, task.id)
  await drainTicketJobs(prisma, s, seen)

  // Same editor and same words as the real reply below. Only the authenticated origin differs.
  for (const origin of [{ kind: 'token', keyId: randomUUID() }, { kind: 'system' }] as const) {
    const posted = await createTaskComment(prisma, {
      organizationId: s.organizationId, teamId: s.teamId, userId: s.editorId, isOrganizationAdmin: false, origin,
    }, { taskId: task.id, body: 'Yes, keep it.' })
    assert.ok(!('error' in posted))
    const event = await prisma.taskEvent.findFirstOrThrow({ where: {
      taskId: task.id, eventType: 'comment_added', payload: { path: ['commentId'], equals: posted.comment.id },
    } })
    assert.deepEqual((event.payload as Record<string, unknown>).origin, origin)
    assert.equal(Object.hasOwn(event.payload as object, 'answeredWorkIds'), false)
    await drainTicketJobs(prisma, s, seen)
    const waiting = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    assert.deepEqual(waiting.awaitingAnswerAt, asked.awaitingAnswerAt)
    assert.equal(waiting.clockStartedAt, null)
    assert.equal(waiting.wakeCount, asked.wakeCount)
  }

  // An ordinary comment of the editor's before the question — the trigger
  // follows moves only — would wake nothing; this one answers.
  assert.ok(!('error' in await commentAs(prisma, s, task.id, s.editorId, 'Yes, keep it.')))
  const answer = await prisma.taskEvent.findFirstOrThrow({
    where: {
      taskId: task.id,
      eventType: 'comment_added',
      payload: { path: ['answeredWorkIds'], array_contains: [work.id] },
    },
  })
  const closed = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
  assert.equal(closed.awaitingAnswerAt, null, 'the answer closed the question in its own transaction')
  assert.ok(closed.clockStartedAt, 'and the clock runs again')

  await drainTicketJobs(prisma, s, seen)
  const woken = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
  assert.equal(woken.lastWakeReason, 'ticket_commented')
  assert.equal(woken.wakeCount, asked.wakeCount + 1)
  const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({
    where: { triggerId_dedupeKey: { triggerId: s.triggerId, dedupeKey: `ticket:${s.triggerId}:${answer.id}` } },
  })
  assert.equal(delivery.status, 'delivered')

  // With no question open, the same trigger ignores a comment again.
  await finishRuns(prisma, work.threadId)
  await commentAs(prisma, s, task.id, s.editorId, 'One more thing.')
  await drainTicketJobs(prisma, s, seen)
  assert.equal((await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).wakeCount, woken.wakeCount)
})

runDatabaseTest('a ticket owner without board access can answer without waking or reassigning the work', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma, { machineAccess: true })
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const seen = new Set<string>()
  const { task, work } = await startWork(prisma, s, seen)
  // Ticket ownership allows comments without board-editing membership or
  // replacing the working agent as assignee.
  await prisma.task.update({ where: { id: task.id }, data: { ownerUserId: s.outsiderId } })
  await prisma.teamMember.create({ data: { teamId: s.teamId, userId: s.outsiderId, role: 'member' } })
  const asked = await ask(prisma, s, work, task.id)
  await drainTicketJobs(prisma, s, seen)

  assert.ok(!('error' in await commentAs(prisma, s, task.id, s.outsiderId, 'I reported it: keep the query string.')))
  await drainTicketJobs(prisma, s, seen)
  const after = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
  assert.equal(after.awaitingAnswerAt, null, 'the reply closed the question')
  assert.ok(after.clockStartedAt)
  assert.equal(after.wakeCount, asked.wakeCount, 'but woke nothing: the origin rule holds')

  // Time passing does not invent a new wake: the agent chooses its reminder.
  await prisma.agentTicketWork.update({
    where: { id: work.id }, data: { lastWakeAt: new Date(Date.now() - 31 * MINUTE) },
  })
  await prisma.run.updateMany({
    where: { threadId: work.threadId }, data: { finishedAt: new Date(Date.now() - 31 * MINUTE) },
  })
  await runTicketWorkSweep(prisma)
  const quiet = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
  assert.equal(quiet.lastWakeReason, asked.lastWakeReason)
  assert.equal(quiet.wakeCount, asked.wakeCount)
})
