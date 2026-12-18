import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { ensureDefaultThread, ensureSharedAgentDm, mapTriggerRecord } from '@nessie/team-admin'
import { PrismaClient } from '@prisma/client'
import { runCancelScheduledTaskTool, runScheduleTaskTool } from '../../src/run/schedule-tools.js'
import { runScheduleMessageTool } from '../../src/run/schedule-message-tool.js'
import { operatorContext, seedProjectOperatorWorld } from './project-operator-fixture.js'
import { runDatabaseTest } from './support.js'

const task = {
  instructions: 'Check the invoice register.',
  name: 'Invoice register check',
  schedule: { kind: 'recurring', cron: '0 9 * * 1,4', timezone: 'UTC' },
}

const setup = async (t: TestContext, general = false) => {
  const prisma = new PrismaClient()
  const world = await seedProjectOperatorWorld(prisma)
  t.after(() => world.cleanup().then(() => prisma.$disconnect()))
  const dmId = await ensureSharedAgentDm(prisma, {
    agentId: world.ctoId, agentName: 'CTO', userId: world.ownerId,
    organizationId: world.organizationId, projectId: world.projectId, teamId: world.teamId,
  })
  const threadId = general ? await ensureDefaultThread(prisma, dmId) : (await prisma.thread.create({ data: {
    channelId: dmId, agentId: world.ctoId, startedByUserId: world.ownerId,
  } })).id
  const turn = async (messageId?: string) => {
    const context = await operatorContext(prisma, world, world.ownerId, {
      channelId: dmId, threadId, messageId, restartOf: Boolean(messageId),
    })
    context.consumedSources!.openRequestedReads({
      userId: world.ownerId, messageId: context.run.messageId, scopeKeys: new Set(),
    })
    return { ...context, resolvedBuiltinToolIds: new Set(['agent_conversation_move']) }
  }
  return { prisma, s: { ...world, dmId }, context: await turn(), turn }
}

runDatabaseTest('a second create cannot correct a DM schedule by duplicating the work', async t => {
  const { prisma, s, context, turn } = await setup(t)
  const where = { agentId: s.ctoId, targetChannelId: s.dmId, name: task.name }
  await runScheduleTaskTool(context, { ...task, conversation: 'here' })
  const first = await prisma.agentTrigger.findFirstOrThrow({ where })
  assert.equal(first.reportThreadId, context.run.threadId)
  assert.ok(Object.hasOwn(first.config as object, 'scheduleRequestKey'))
  assert.ok(!Object.hasOwn(mapTriggerRecord(first).config, 'scheduleRequestKey'))
  const threads = await prisma.thread.count({ where: { channelId: s.dmId } })
  await assert.rejects(runScheduleTaskTool(context, { ...task, id: first.id, conversation: 'own' }),
    /agent_conversation_move/)
  const unattended = { ...context, run: { ...context.run, interactive: false } }
  await assert.rejects(runScheduleTaskTool(unattended, { ...task, id: first.id, conversation: 'own' }),
    (error: Error) => {
      assert.match(error.message, /keeps where the task reports/)
      assert.doesNotMatch(error.message, /agent_conversation_move/)
      return true
    })
  const restart = await turn(context.run.messageId)
  await assert.rejects(runScheduleTaskTool(restart, { ...task, conversation: 'own' }), (error: Error) => {
    assert.ok(error.message.includes(first.id))
    assert.match(error.message, /agent_conversation_move/)
    assert.ok(error.message.includes(JSON.stringify({ sources: [first.id], to: 'new' })))
    return true
  })
  assert.equal(await prisma.thread.count({ where: { channelId: s.dmId } }), threads)
  assert.deepEqual(await prisma.agentTrigger.findMany({ where }), [first])

  const later = await turn()
  await runScheduleTaskTool(later, task)
  assert.equal(await prisma.agentTrigger.count({ where }), 2, 'another message may request the same work')
})

runDatabaseTest('concurrent schedule calls agree on one task but permit different work in a turn', async t => {
  const { prisma, s, context } = await setup(t)
  const create = (conversation: string) =>
    runScheduleTaskTool({ ...context, toolCallId: randomUUID() }, { ...task, conversation })
  const outcomes = await Promise.allSettled([create('here'), create('own')])
  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1)
  const where = { agentId: s.ctoId, targetChannelId: s.dmId, name: task.name }
  assert.equal(await prisma.agentTrigger.count({ where }), 1)
  const winner = await prisma.agentTrigger.findFirstOrThrow({ where })
  const refusal = outcomes.find(result => result.status === 'rejected')
  assert.ok(refusal?.reason instanceof Error && refusal.reason.message.includes(winner.id))
  await runScheduleTaskTool(context, { ...task, instructions: 'Check the receipts instead.' })
  await runScheduleTaskTool(context, { ...task, schedule: { kind: 'interval', every_minutes: 120 } })
  assert.equal(await prisma.agentTrigger.count({ where }), 3)
})

runDatabaseTest('amending or cancelling work releases its original timing and instructions', async t => {
  const { prisma, context } = await setup(t)
  const where = { agentId: context.agentId, targetChannelId: context.channel.id, enabled: true }
  await runScheduleTaskTool(context, task)
  const first = await prisma.agentTrigger.findFirstOrThrow({ where })
  await runScheduleTaskTool(context, { id: first.id, instructions: 'Check receipts.' })
  await runScheduleTaskTool(context, task)
  const second = await prisma.agentTrigger.findFirstOrThrow({ where: { ...where, id: { not: first.id } } })
  await runCancelScheduledTaskTool(context, { id: second.id })
  await runScheduleTaskTool(context, { ...task, conversation: 'here' })
  assert.equal(await prisma.agentTrigger.count({ where }), 2)
})

runDatabaseTest('neither an amendment nor a retry suggests moving a schedule into General', async t => {
  const { prisma, context } = await setup(t, true)
  await runScheduleTaskTool(context, { ...task, conversation: 'own' })
  const where = { agentId: context.agentId, targetChannelId: context.channel.id }
  const first = await prisma.agentTrigger.findFirstOrThrow({ where })
  for (const id of [first.id, undefined]) {
    await assert.rejects(runScheduleTaskTool(context, { ...task, id, conversation: 'here' }), (error: Error) => {
      assert.match(error.message, id ? /keeps where the task reports/ : /already exists for this message/)
      assert.doesNotMatch(error.message, /agent_conversation_move/)
      return true
    })
  }
  assert.deepEqual(await prisma.agentTrigger.findMany({ where }), [first])
})

runDatabaseTest('the duplicate notice reflects the current placement and available actions', async t => {
  const { prisma, context } = await setup(t)
  const where = { agentId: context.agentId, targetChannelId: context.channel.id }
  await runScheduleTaskTool(context, task)
  const first = await prisma.agentTrigger.findFirstOrThrow({ where })
  assert.ok(first.reportThreadId && first.reportThreadId !== context.run.threadId)
  await assert.rejects(runScheduleTaskTool(context, { ...task, conversation: 'here' }), (error: Error) => {
    assert.ok(error.message.includes(JSON.stringify({ sources: [first.id], to: context.run.threadId })))
    return true
  })
  const withoutMove = { ...context, resolvedBuiltinToolIds: new Set<string>() }
  await assert.rejects(runScheduleTaskTool(withoutMove, { ...task, conversation: 'here' }), (error: Error) => {
    assert.ok(error.message.includes(first.id))
    assert.doesNotMatch(error.message, /agent_conversation_move/)
    return true
  })
  await prisma.agentTrigger.update({ where: { id: first.id }, data: { reportThreadId: context.run.threadId } })
  await assert.rejects(runScheduleTaskTool(context, { ...task, conversation: 'here' }), (error: Error) => {
    assert.ok(error.message.includes(context.run.threadId))
    assert.doesNotMatch(error.message, /agent_conversation_move/)
    return true
  })

  await runScheduleMessageTool(context, { name: task.name, content: task.instructions, schedule: task.schedule })
  const unattended = { ...context, run: { ...context.run, interactive: false } }
  await runScheduleTaskTool(unattended, task)
  assert.equal(await prisma.agentTrigger.count({ where }), 3)
})
