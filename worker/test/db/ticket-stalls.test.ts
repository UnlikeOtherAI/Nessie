import assert from 'node:assert/strict'

import { PrismaClient } from '@prisma/client'
import { ensureTicketWorkCheckBack, readStalledTickets, TICKET_WORK_HOURLY_CHECK_NOTE } from '@nessie/team-admin'

import { fireTicketWorkReminder } from '../../src/control/agent-reminder-fire.js'
import { restoreTicketWorkChecks } from '../../src/control/ticket-work-sweep.js'
import { runTicketListTool } from '../../src/run/pa-tools/tickets.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { runDatabaseTest } from './support.js'
import {
  drainTicketJobs, finishRuns, move, newTask, seedTicketWork, ticketWorkInteractiveTurn, ticketWorkToolContext,
  type TicketWorkSeed,
} from './ticket-work-fixture.js'

// Tickets that stopped moving, against Postgres (docs/standards/ticket-stalls.md):
// what the check gathers, what an agent is told, and the hourly check it relies on.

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
const checksOf = (prisma: PrismaClient, workId: string) =>
  prisma.agentReminder.findMany({ where: { workId, status: 'pending' } })

runDatabaseTest('the check tells idle, planned, asked, blocked and running work apart', async (t) => {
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
  assert.deepEqual(await reasons(), [], 'the agent said when it will look again')
  assert.deepEqual(await reasons(later(4 * 24 * 60)), [[task.id, 'quiet']], 'which does not hide it for ever')
  await prisma.agentReminder.delete({ where: { id: reminder.id } })

  await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: null })
  assert.deepEqual(await reasons(), [[task.id, 'idle']], 'the automatic hourly check is no plan')
  const wake = (lastWakeReason: string, lastWakeAt: Date) =>
    prisma.agentTicketWork.update({ where: { id: work.id }, data: { lastWakeAt, lastWakeReason } })
  await wake('ticket_commented', later(85))
  assert.deepEqual(await reasons(), [], 'somebody just wrote to it')
  await wake('reminder', later(85))
  assert.deepEqual(await reasons(), [[task.id, 'idle']], 'its agent only looked')
  await wake('ticket_commented', new Date())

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

runDatabaseTest('an agent whose runs fail is listed at once, until a run ends well or one is on its way', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const { task, work } = await startWork(prisma, s, new Set())
  const stalls = async () => (await read(prisma, s, later(20)))
    .map(({ reason, since, taskId }) => ({ reason, since, taskId }))
  const endRun = (status: 'completed' | 'failed', finishedAt: Date, reason?: string) => prisma.run.create({ data: {
    agentId: s.agentId, threadId: work.threadId, ticketWorkId: work.id, status, finishedAt,
    ...(reason ? { tasks: { create: { organizationId: s.organizationId, title: 'Run', status: 'failed',
      events: { create: { eventType: 'run.failed', payload: { message: 'refused', reason } } } } } } : {}),
  } })
  await prisma.agentReminder.create({ data: {
    agentId: s.agentId, threadId: work.threadId, workId: work.id, dueAt: later(30), note: 'CI',
  } })

  await endRun('completed', later(1))
  assert.deepEqual(await stalls(), [])
  const first = later(2)
  await endRun('failed', first)
  assert.deepEqual(await stalls(), [{ reason: 'failing', since: first, taskId: task.id }])
  await endRun('failed', later(3), 'provider_connection_unavailable')
  assert.deepEqual(await stalls(), [{ reason: 'model_unavailable', since: first, taskId: task.id }])
  await endRun('failed', later(4), 'overloaded')
  assert.deepEqual(await stalls(), [{ reason: 'failing', since: first, taskId: task.id }], 'the last failure says why')

  const retry = await prisma.run.create({ data: {
    agentId: s.agentId, threadId: work.threadId, ticketWorkId: work.id, status: 'pending',
  } })
  assert.deepEqual(await stalls(), [], 'the next run is on its way')
  await prisma.run.update({ where: { id: retry.id }, data: { status: 'completed', finishedAt: later(5) } })
  assert.deepEqual(await stalls(), [])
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
  const coverage = ' Only the most recent 200 matches are considered. Older matches may be missing.'
  const stallCoverage = ' Only the 200 In progress tickets with the oldest updates are checked. More recent updates may be missing.'
  assert.equal(none.outputPreview, 'No matches (visible project tickets, in_progress, needs attention).' + stallCoverage)
  const incompatible = await runTicketListTool(context, { needsAttention: true, status: 'done' })
  assert.match(incompatible.outputPreview, /in_progress, needs attention, requested status=done/)
  const filtered = await runTicketListTool(context, { status: 'cancelled' })
  assert.equal(filtered.outputPreview, 'No matches (visible project tickets, cancelled).' + coverage)
  const all = await runTicketListTool(context, {})
  assert.match(all.outputPreview, /visible project tickets, all statuses/)
  assert.ok(all.outputPreview.includes(coverage))
  for (const id of [task.id, busy.task.id]) assert.ok(all.outputPreview.includes(id))

  await prisma.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: new Date() } })
  const listed = await runTicketListTool(context, { needsAttention: true })
  assert.match(listed.outputPreview, new RegExp(`Tickets \\(1\\)[^]*${task.id}[^]*not moving: it waits for a person to answer`))
  assert.ok(listed.outputPreview.includes(stallCoverage))
  assert.doesNotMatch(listed.outputPreview, new RegExp(busy.task.id))
  // The plain list says nothing about stalls.
  assert.doesNotMatch((await runTicketListTool(context, {})).outputPreview, /not moving/)
})

runDatabaseTest('the hourly check tells the agent that its ticket is not moving, and why', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma, { machineAccess: true })
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const { work } = await startWork(prisma, s, new Set())
  const toldAfter = async (minutes: number) => {
    await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: null, now: later(minutes - 60) })
    const [check] = await checksOf(prisma, work.id)
    await fireTicketWorkReminder(prisma, check!.id, {
      now: later(minutes), humanAuthorityAdmission: localFixtureAdmission(prisma),
    })
    const run = await prisma.run.findFirstOrThrow({ where: { ticketWorkId: work.id }, orderBy: { createdAt: 'desc' } })
    await finishRuns(prisma, work.threadId)
    return (await prisma.message.findUniqueOrThrow({ where: { id: run.triggerMessageId! } })).content
  }

  assert.doesNotMatch(await toldAfter(30), /it is not moving/)
  assert.match(await toldAfter(90), /it is not moving: its agent’s work is open, but nothing is moving it/)
  await prisma.agentTicketWork.update({ where: { id: work.id }, data: { lastPrState: 'MERGED' } })
  assert.match(await toldAfter(95), /it is not moving: its pull request merged, but the ticket was not moved on/)
})

runDatabaseTest('live work that lost its hourly check gets it back, unless a person stopped it', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const { work } = await startWork(prisma, s, new Set())
  const endRunsAs = (status: 'cancelled' | 'failed') =>
    prisma.run.updateMany({ where: { ticketWorkId: work.id }, data: { status } })
  const restored = async (now = new Date()) => {
    await restoreTicketWorkChecks(prisma, now)
    return (await checksOf(prisma, work.id)).map((check) => check.note)
  }

  await endRunsAs('cancelled')
  assert.deepEqual(await restored(), [], 'a person stopped the run')
  await endRunsAs('failed')
  assert.deepEqual(await restored(later(25 * 60)), [], 'old work is listed, not woken')
  assert.deepEqual(await restored(), [TICKET_WORK_HOURLY_CHECK_NOTE])
  assert.deepEqual(await restored(), [TICKET_WORK_HOURLY_CHECK_NOTE], 'one check at a time')

  await prisma.agentReminder.updateMany({
    where: { workId: work.id }, data: { status: 'cancelled', cancelledReason: 'person' },
  })
  assert.deepEqual(await restored(), [], 'a person cancelled the check')
})
