import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { buildNextScheduledRunAt, buildTriggerPrompt } from '@nessie/runtime'
import { runCancelScheduledTaskTool, runListScheduledTasksTool, runScheduleTaskTool } from '../../src/run/schedule-tools.js'
import { holdAgent, whileItWaits } from '../../../packages/team-admin/test/agent-source-conversation-fixture.js'
import { operatorContext, seedProjectOperatorWorld } from './project-operator-fixture.js'
import { sweepDueScheduledTriggers } from '../../src/control/trigger-scheduler.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

runDatabaseTest('the amended recurring task retains its identity, cadence and authorizer in PostgreSQL', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedProjectOperatorWorld(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))
  const context = await operatorContext(prisma, s, s.ownerId, { channelId: s.dmId })
  await runScheduleTaskTool(context, { instructions: 'Post the time', name: 'Clock',
    schedule: { kind: 'interval', every_minutes: 5 } })
  const before = await prisma.agentTrigger.findFirstOrThrow({ where: { agentId: s.ctoId, name: 'Clock' } })
  const instructions = 'Actually post free HDD space on every connected machine every 5 mins; first post now.'
  await runScheduleTaskTool(context, { id: before.id, instructions, name: 'Disk space' })
  const after = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: before.id } })
  assert.deepEqual(after.config, { ...before.config as object, prompt: instructions })
  assert.equal(after.type, before.type)
  assert.equal(after.nextRunAt?.toISOString(), before.nextRunAt?.toISOString())
  assert.equal(after.targetChannelId, before.targetChannelId)
  assert.equal(after.targetThreadId, before.targetThreadId)
  assert.equal(after.name, 'Disk space')
  assert.equal(await prisma.agentTrigger.count({ where: { agentId: s.ctoId } }), 1)
  assert.ok((await runListScheduledTasksTool(context, { id: before.id })).outputPreview.includes(instructions))

  // These are the same saved config and timing functions the scheduler reads.
  assert.ok(buildTriggerPrompt({ config: after.config, triggerType: after.type,
    source: 'scheduler', payload: {} }).includes(instructions))
  assert.equal(buildNextScheduledRunAt({ config: after.config, type: after.type,
    from: after.nextRunAt!, now: after.nextRunAt! })!.getTime() - after.nextRunAt!.getTime(), 5 * 60_000)
  await runScheduleTaskTool(context, { id: before.id, instructions, schedule: { kind: 'interval', every_minutes: 10 } })
  const retimed = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: before.id } })
  assert.equal((retimed.config as { interval_minutes: number }).interval_minutes, 10)
  assert.equal(buildNextScheduledRunAt({ config: retimed.config, type: retimed.type,
    from: retimed.nextRunAt!, now: retimed.nextRunAt! })!.getTime() - retimed.nextRunAt!.getTime(), 10 * 60_000)

  await prisma.agentTrigger.update({ where: { id: before.id }, data: { schedulerClaimId: randomUUID() } })
  await assert.rejects(runScheduleTaskTool(context, { id: before.id, instructions: 'racing edit' }), /being dispatched/)
  assert.deepEqual((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: before.id } })).config, retimed.config)
  await prisma.agentTrigger.update({ where: { id: before.id }, data: { schedulerClaimId: null } })

  const other = await operatorContext(prisma, s, s.memberId, { channelId: s.dmId })
  await assert.rejects(runScheduleTaskTool(other, { id: before.id, instructions: 'foreign edit' }), /No active/)
  const elsewhere = await operatorContext(prisma, s, s.ownerId, { channelId: s.elsewhereId })
  const foreignTeam = await prisma.channel.findUniqueOrThrow({ where: { id: s.elsewhereId }, select: { teamId: true } })
  elsewhere.actorContext.tenant.teamId = foreignTeam.teamId!
  elsewhere.actorContext.actionContext.teamId = foreignTeam.teamId!
  await assert.rejects(runScheduleTaskTool(elsewhere, { id: before.id, instructions: 'cross-team edit' }), /No active/)
  assert.match((await runListScheduledTasksTool(elsewhere, { id: before.id })).outputPreview, /no scheduled tasks/)
  await runCancelScheduledTaskTool(context, { id: before.id })
  const cancelled = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: before.id } })
  assert.equal(cancelled.enabled, false)
  assert.equal(cancelled.status, 'paused')
  await assert.rejects(runScheduleTaskTool(context, { id: before.id, instructions: 'restart' }), /No active/)
})

runDatabaseTest('an amendment takes the agent\'s row before the task\'s, as deleting the agent does', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedProjectOperatorWorld(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))
  const context = await operatorContext(prisma, s, s.ownerId, { channelId: s.dmId })
  await runScheduleTaskTool(context, { instructions: 'Post the time', name: 'Clock',
    schedule: { kind: 'once', at: '2999-01-01T09:00:00Z' } })
  const task = await prisma.agentTrigger.findFirstOrThrow({ where: { agentId: s.ctoId, name: 'Clock' } })
  const amend = (minutes: number) => () => runScheduleTaskTool(context, { id: task.id, instructions: 'Post the time',
    schedule: { kind: 'interval', every_minutes: minutes } })
  await whileItWaits(prisma, task.id, holdAgent(s.ctoId), amend(5))
  const repeating = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: task.id } })
  assert.equal(repeating.type, 'interval')
  await assert.rejects(whileItWaits(prisma, task.id, holdAgent(s.ctoId, { deleted: true }), amend(10)),
    /changed, was cancelled or is being dispatched/)
  assert.deepEqual(await prisma.agentTrigger.findUniqueOrThrow({ where: { id: task.id } }), repeating)
})

runDatabaseTest('the scheduler fires the amended instructions and cancellation prevents the next occurrence', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedProjectOperatorWorld(prisma)
  let threadId: string | undefined
  t.after(async () => {
    if (threadId) await prisma.queueJob.deleteMany({ where: { payload: { path: ['threadId'], equals: threadId } } })
    await s.cleanup()
    await prisma.$disconnect()
  })
  const context = await operatorContext(prisma, s, s.ownerId)
  threadId = context.run.threadId
  await prisma.channelMember.create({ data: { channelId: s.engId, userId: s.ownerId } })
  await runScheduleTaskTool(context, { instructions: 'Post the time', schedule: { kind: 'interval', every_minutes: 5 } })
  const trigger = await prisma.agentTrigger.findFirstOrThrow({ where: { agentId: s.ctoId } })
  const instructions = 'Report free disk space for all connected machines.'
  await runScheduleTaskTool(context, { id: trigger.id, instructions })
  await sweepDueScheduledTriggers(prisma, { limit: 10, now: trigger.nextRunAt! })
  const run = await prisma.run.findFirstOrThrow({ where: { triggerId: trigger.id } })
  const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: run.triggerMessageId! } })
  assert.equal(kickoff.content, instructions)
  assert.equal(kickoff.threadId, threadId)
  assert.equal(run.status, 'pending')
  const advanced = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })
  assert.equal(advanced.nextRunAt!.getTime() - trigger.nextRunAt!.getTime(), 5 * 60_000)
  await runCancelScheduledTaskTool(context, { id: trigger.id })
  await sweepDueScheduledTriggers(prisma, { limit: 10, now: advanced.nextRunAt! })
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: trigger.id } }), 1)
})

runDatabaseTest('an amendment chooses a conversation only when it makes a one-off repeat', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedProjectOperatorWorld(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))
  const context = await operatorContext(prisma, s, s.ownerId, { channelId: s.dmId })
  await runScheduleTaskTool(context, { instructions: 'Post the time', name: 'Clock',
    schedule: { kind: 'interval', every_minutes: 5 } })
  const repeating = await prisma.agentTrigger.findFirstOrThrow({ where: { agentId: s.ctoId, name: 'Clock' } })
  await assert.rejects(runScheduleTaskTool(context, { id: repeating.id, instructions: 'Post the time',
    conversation: 'own' }), /keeps where the task reports/, 'a repeating task keeps where it reports')
  await assert.rejects(runScheduleTaskTool(context, { id: repeating.id, instructions: 'Post the time',
    schedule: { kind: 'interval', every_minutes: 10 }, conversation: 'here' }), /keeps where the task reports/)
  assert.deepEqual((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: repeating.id } })).config,
    repeating.config, 'a refused amendment writes nothing')

  await runScheduleTaskTool(context, { instructions: 'Remind me', name: 'Once',
    schedule: { kind: 'once', at: new Date(Date.now() + 3_600_000).toISOString() } })
  const oneOff = await prisma.agentTrigger.findFirstOrThrow({ where: { agentId: s.ctoId, name: 'Once' } })
  await assert.rejects(runScheduleTaskTool(context, { id: oneOff.id, instructions: 'Remind me',
    conversation: 'own' }), /keeps where the task reports/, 'still a one-off: nothing to choose')
  const made = await runScheduleTaskTool(context, { id: oneOff.id, instructions: 'Remind me',
    schedule: { kind: 'recurring', cron: '0 9 * * 1' }, conversation: 'here' })
  assert.match(made.outputPreview, /Updated scheduled task/)
  const after = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: oneOff.id } })
  assert.equal((after.config as Record<string, unknown>)['mode'], undefined, 'it repeats now')
})
