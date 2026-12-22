import assert from 'node:assert/strict'

import { PrismaClient } from '@prisma/client'
import { readStalledTickets } from '@nessie/team-admin'

import { reattemptTicketWorkDelivery } from '../../src/control/ticket-work-retry.js'
import { sweepStalledTicketWork } from '../../src/control/ticket-work-stall-wake.js'
import { runTicketListTool } from '../../src/run/pa-tools/tickets.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { runDatabaseTest } from './support.js'
import {
  drainTicketJobs, finishRuns, move, newTask, seedTicketWork, ticketWorkInteractiveTurn, ticketWorkToolContext,
  type TicketWorkSeed,
} from './ticket-work-fixture.js'

// Tickets that stopped moving, against Postgres (docs/standards/ticket-stalls.md):
// what the check gathers, what an agent is told, and the one wake a stall gets.

const MINUTE = 60_000

const startWork = async (prisma: PrismaClient, s: TicketWorkSeed, seen: Set<string>, title?: string) => {
  const task = await newTask(prisma, s, title ? { title } : {})
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, seen)
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { triggerId: s.triggerId, taskId: task.id } })
  await finishRuns(prisma, work.threadId)
  return { task, work }
}

/** Look at the project from later on, so nothing has to be back-dated. */
const later = (minutes: number) => new Date(Date.now() + minutes * MINUTE)
const read = (prisma: PrismaClient, s: TicketWorkSeed, now: Date) =>
  readStalledTickets(prisma, { organizationId: s.organizationId, projectId: s.projectId, now })
const quietDeliveries = (prisma: PrismaClient, s: TicketWorkSeed) =>
  prisma.agentTriggerDelivery.findMany({ where: { triggerId: s.triggerId, source: 'quiet' } })

runDatabaseTest('the check tells idle, scheduled, asked, blocked and running work apart', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const { task, work } = await startWork(prisma, s, new Set())
  const reasons = async (now = later(90)) => (await read(prisma, s, now)).map((stall) => [stall.taskId, stall.reason])

  assert.deepEqual(await reasons(later(30)), [], 'half an hour is a pause')
  assert.deepEqual(await reasons(), [[task.id, 'idle']])

  const reminder = await prisma.agentReminder.create({ data: {
    agentId: s.agentId, threadId: work.threadId, workId: work.id, dueAt: later(240), note: 'CI',
  } })
  assert.deepEqual(await reasons(), [], 'the agent chose when to look again')
  await prisma.agentReminder.delete({ where: { id: reminder.id } })

  const run = await prisma.run.create({ data: {
    agentId: s.agentId, threadId: work.threadId, ticketWorkId: work.id, status: 'running',
  } })
  assert.deepEqual(await reasons(), [], 'a run is working on it')
  await prisma.run.update({ where: { id: run.id }, data: { status: 'waiting_input' } })
  assert.deepEqual(await reasons(later(1)), [[task.id, 'waiting_person']])
  await prisma.run.update({ where: { id: run.id }, data: { status: 'completed', finishedAt: later(60) } })
  assert.deepEqual(await reasons(), [], 'the run that just finished is activity')
  await prisma.run.delete({ where: { id: run.id } })

  const blocker = await newTask(prisma, s, { title: 'Pick a provider' })
  await prisma.taskDependency.create({ data: { taskId: task.id, dependsOnTaskId: blocker.id } })
  assert.deepEqual(await reasons(), [[task.id, 'blocked']])
  await prisma.task.update({ where: { id: blocker.id }, data: { status: 'done' } })
  assert.deepEqual(await reasons(), [[task.id, 'idle']])

  await prisma.agentTicketWork.update({ where: { id: work.id }, data: { lastPrState: 'MERGED' } })
  assert.deepEqual(await reasons(), [[task.id, 'merged']])

  // Only In progress is checked, and only this project.
  await move(prisma, s, task.id, s.columns.review)
  assert.deepEqual(await reasons(), [])
})

runDatabaseTest('ticket_list needsAttention gives an agent the stalled tickets with their reasons', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const seen = new Set<string>()
  const { task, work } = await startWork(prisma, s, seen, 'Stalled one')
  const busy = await startWork(prisma, s, seen, 'Busy one')
  const context = await ticketWorkInteractiveTurn(prisma, s, ticketWorkToolContext(prisma, s, work))

  const none = await runTicketListTool(context, { needsAttention: true })
  assert.match(none.outputPreview, /Every ticket In progress in this project is moving/)

  await prisma.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: new Date() } })
  const listed = await runTicketListTool(context, { needsAttention: true })
  assert.match(listed.outputPreview, new RegExp(`Tickets \\(1\\)[\\s\\S]*${task.id}.*not moving: it waits for a person to answer`))
  assert.doesNotMatch(listed.outputPreview, new RegExp(busy.task.id))
  // The plain list says nothing about stalls.
  assert.doesNotMatch((await runTicketListTool(context, {})).outputPreview, /not moving/)
})

runDatabaseTest('a stall wakes the ticket’s own agent once, and again only after something else woke it', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma, { machineAccess: true })
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const { task, work } = await startWork(prisma, s, new Set())
  const sweep = (now: Date) => sweepStalledTicketWork(prisma, { now, humanAuthorityAdmission: localFixtureAdmission(prisma) })

  await sweep(later(30))
  assert.equal((await quietDeliveries(prisma, s)).length, 0)

  await Promise.all([sweep(later(90)), sweep(later(90))])
  const [delivery, ...others] = await quietDeliveries(prisma, s)
  assert.equal(others.length, 0, 'two sweeps at once wake it once')
  assert.equal(delivery?.status, 'delivered', delivery?.errorMessage ?? undefined)
  const woken = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
  assert.equal(woken.lastWakeReason, 'quiet')
  assert.equal(woken.status, 'active')
  const run = await prisma.run.findFirstOrThrow({ where: { ticketWorkId: work.id }, orderBy: { createdAt: 'desc' } })
  const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: run.triggerMessageId! } })
  assert.match(kickoff.content, /nothing is moving it/)
  assert.match(kickoff.content, /check_back_in/)

  // The agent looked, had nothing to add and scheduled nothing: it is not asked again.
  await finishRuns(prisma, work.threadId)
  await sweep(later(300))
  assert.equal((await quietDeliveries(prisma, s)).length, 1)
  assert.deepEqual((await read(prisma, s, later(300))).map((stall) => stall.taskId), [task.id], 'people still see it')

  // Anything else that wakes it opens a new stretch.
  await prisma.agentTicketWork.update({ where: { id: work.id }, data: { lastWakeAt: new Date(), lastWakeReason: 'ticket_commented' } })
  await sweep(later(90))
  assert.equal((await quietDeliveries(prisma, s)).length, 2)
})

runDatabaseTest('a stall past the horizon, or whose question is open, is never woken', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const { work } = await startWork(prisma, s, new Set())
  await sweepStalledTicketWork(prisma, { now: later(25 * 60) })
  await prisma.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: new Date() } })
  await sweepStalledTicketWork(prisma, { now: later(90) })
  assert.equal((await quietDeliveries(prisma, s)).length, 0)
})

runDatabaseTest('a failed stall wake is retried while it still applies', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma, { machineAccess: true })
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const { task, work } = await startWork(prisma, s, new Set())
  const followedWakeAt = new Date(Date.now() - 90 * MINUTE)
  await prisma.agentTicketWork.update({ where: { id: work.id }, data: { lastWakeAt: followedWakeAt, startedAt: followedWakeAt } })
  await prisma.run.deleteMany({ where: { ticketWorkId: work.id } })
  await prisma.taskEvent.updateMany({ where: { taskId: task.id }, data: { createdAt: followedWakeAt } })
  await prisma.$executeRaw`UPDATE tasks SET updated_at = ${followedWakeAt} WHERE id = ${task.id}::uuid`
  const failed = await prisma.agentTriggerDelivery.create({ data: {
    triggerId: s.triggerId, source: 'quiet', status: 'failed', nextRetryAt: new Date(),
    dedupeKey: `quiet:${work.id}:${followedWakeAt.toISOString()}`, errorMessage: 'the target channel was busy',
    payload: {
      taskId: task.id, eventType: 'quiet', originKind: 'system', outcome: 'follow', wakeReason: 'quiet',
      workId: work.id, followedWakeAt: followedWakeAt.toISOString(),
    },
  } })
  await reattemptTicketWorkDelivery(prisma, {
    organizationId: s.organizationId, payload: failed.payload, retryCount: 1, reuseDeliveryId: failed.id, triggerId: s.triggerId,
  }, localFixtureAdmission(prisma))
  const settled = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: failed.id } })
  assert.equal(settled.status, 'delivered', settled.errorMessage ?? undefined)
})
