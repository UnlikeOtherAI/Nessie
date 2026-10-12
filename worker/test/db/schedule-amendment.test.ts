import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { buildNextScheduledRunAt, buildTriggerPrompt } from '@nessie/runtime'
import { runCancelScheduledTaskTool, runListScheduledTasksTool, runScheduleTaskTool } from '../../src/run/schedule-tools.js'
import { operatorContext, seedProjectOperatorWorld } from './project-operator-fixture.js'
import { runDatabaseTest } from './support.js'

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
