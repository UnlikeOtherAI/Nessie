import assert from 'node:assert/strict'
import { PrismaClient, type Prisma } from '@prisma/client'
import { listAgentTriggers, listDoneAgentTriggers } from '@nessie/team-admin'
import { sweepDueScheduledTriggers } from '../../src/control/trigger-scheduler.js'
import { runListScheduledTasksTool, runScheduleTaskTool } from '../../src/run/schedule-tools.js'
import { operatorContext, seedProjectOperatorWorld } from './project-operator-fixture.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

/**
 * A one-off an agent scheduled, through the real scheduler: once it has fired
 * it is done everywhere at once (docs/standards/done-schedules.md) — in what
 * the agent lists, in the record every surface reads, and in the two lists the
 * Schedule tab is built from — and a new time brings it back.
 */

const inAnHour = () => new Date(Date.now() + 60 * 60_000)
const lineFor = (output: string, id: string): string =>
  output.split('\n').find((line) => line.includes(id)) ?? ''

runDatabaseTest('a one-off the scheduler has fired is done for the agent and for every list, until it is re-timed', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedProjectOperatorWorld(prisma)
  const holder = { authorUserId: null, viewerUserId: s.ownerId }
  let threadId: string | undefined
  t.after(async () => {
    if (threadId) await prisma.queueJob.deleteMany({ where: { payload: { path: ['threadId'], equals: threadId } } })
    await s.cleanup()
    await prisma.$disconnect()
  })
  const context = await operatorContext(prisma, s, s.ownerId)
  threadId = context.run.threadId
  await prisma.channelMember.create({ data: { channelId: s.engId, userId: s.ownerId } })

  await runScheduleTaskTool(context, { instructions: 'Remind the team about the release.', name: 'Release reminder',
    schedule: { kind: 'once', at: inAnHour().toISOString() } })
  const waiting = await prisma.agentTrigger.findFirstOrThrow({ where: { agentId: s.ctoId } })
  assert.match(lineFor((await runListScheduledTasksTool(context)).outputPreview, waiting.id), /\(thread .*; active, next /)
  assert.deepEqual((await listDoneAgentTriggers(prisma, s.ctoId, holder, {})).data, [])

  await sweepDueScheduledTriggers(prisma, { limit: 10, now: waiting.nextRunAt! })
  const fired = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: waiting.id } })
  // What the scheduler leaves behind is exactly the row that used to read Active.
  assert.equal(fired.nextRunAt, null)
  assert.equal(fired.status, 'active')
  assert.equal(fired.enabled, true)
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: waiting.id } }), 1)

  assert.match(lineFor((await runListScheduledTasksTool(context)).outputPreview, waiting.id), /; done, next n\/a\)/)
  const done = await listDoneAgentTriggers(prisma, s.ctoId, holder, {})
  assert.deepEqual(done.data.map((record) => [record.id, record.done]), [[waiting.id, true]])
  assert.deepEqual((await listDoneAgentTriggers(prisma, s.ctoId, { authorUserId: null }, {})).data, [])
  assert.deepEqual(await listAgentTriggers(prisma, s.ctoId, holder, { state: 'live' }), [])

  // The agent gives it a new time in conversation: it is live again, not a second schedule.
  await runScheduleTaskTool(context, { id: waiting.id, instructions: 'Remind the team about the release.',
    schedule: { kind: 'once', at: inAnHour().toISOString() } })
  assert.match(lineFor((await runListScheduledTasksTool(context)).outputPreview, waiting.id), /; active, next 2/)
  assert.deepEqual((await listDoneAgentTriggers(prisma, s.ctoId, holder, {})).data, [])
  assert.deepEqual((await listAgentTriggers(prisma, s.ctoId, holder, { state: 'live' })).map((record) => record.id),
    [waiting.id])
})

runDatabaseTest('no count of schedules an agent holds, finished or live, refuses another', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedProjectOperatorWorld(prisma)
  const holder = { authorUserId: null, viewerUserId: s.ownerId }
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))
  const context = await operatorContext(prisma, s, s.ownerId, { channelId: s.dmId })
  await runScheduleTaskTool(context, { instructions: 'First reminder', name: 'Reminder 0',
    schedule: { kind: 'once', at: inAnHour().toISOString() } })
  const first = await prisma.agentTrigger.findFirstOrThrow({ where: { agentId: s.ctoId } })
  // Twenty-five reminders that have all gone out: the first, spent, and 24 like it.
  const spent = {
    agentId: first.agentId, config: first.config as Prisma.InputJsonValue, enabled: true, nextRunAt: null,
    status: 'active' as const, targetChannelId: first.targetChannelId, targetThreadId: first.targetThreadId,
    type: 'scheduled' as const,
  }
  await prisma.agentTrigger.update({ where: { id: first.id }, data: { nextRunAt: null } })
  await prisma.agentTrigger.createMany({
    data: Array.from({ length: 24 }, (_, index) => ({ ...spent, name: `Reminder ${index + 1}` })),
  })
  assert.equal((await listDoneAgentTriggers(prisma, s.ctoId, holder, {})).meta.total, 25)

  await runScheduleTaskTool(context, { instructions: 'One more', name: 'Reminder 26',
    schedule: { kind: 'once', at: inAnHour().toISOString() } })
  assert.equal(await prisma.agentTrigger.count({ where: { agentId: s.ctoId, name: 'Reminder 26' } }), 1)

  // Twenty-six schedules that can still run: a twenty-seventh is created all the same.
  await prisma.agentTrigger.updateMany({ where: { agentId: s.ctoId, name: { not: 'Reminder 26' } },
    data: { nextRunAt: inAnHour() } })
  await runScheduleTaskTool(context, { instructions: 'And one more', name: 'Reminder 27',
    schedule: { kind: 'once', at: inAnHour().toISOString() } })
  assert.equal(await prisma.agentTrigger.count({ where: { agentId: s.ctoId, name: 'Reminder 27' } }), 1)
})
