import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { sweepDueScheduledTriggers } from '../../src/control/trigger-scheduler.js'
import { PrismaClient } from '@prisma/client'
import { runDatabaseTest } from './support.js'
import { deliverScheduledMessage, persistScheduledAgentMessage, publishScheduledMessage } from '../../src/control/scheduled-message.js'

runDatabaseTest('exact scheduled delivery is atomic with its receipt and publishing outbox', async (t) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: 'Scheduled message test' } })
  t.after(async () => {
    const messages = await prisma.message.findMany({ where: { thread: { channel: { organizationId: organization.id } } },
      select: { id: true } })
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: messages.flatMap(message => [
      `scheduled-message:${message.id}`, `push:${message.id}`,
    ]) } } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const channel = await prisma.channel.create({ data: { label: 'scheduled', slug: 'scheduled',
    organizationId: organization.id, projectId: project.id, teamId: team.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { name: 'Scheduler', organizationId: organization.id,
    projectId: project.id, teamId: team.id } })
  const trigger = await prisma.agentTrigger.create({ data: { agentId: agent.id,
    type: 'scheduled', targetChannelId: channel.id, targetThreadId: thread.id, config: {} } })
  const receipt = await prisma.agentTriggerDelivery.create({ data: { triggerId: trigger.id, dedupeKey: 'one' } })
  const input = { trigger: { id: trigger.id, agentId: agent.id, targetChannelId: channel.id, targetThreadId: thread.id },
    deliveryId: receipt.id, organizationId: organization.id,
    message: { content: '  Dobré ráno!  ', basis: [{ scopeType: 'channel', scopeId: channel.id }], privateSources: [] } }
  await assert.rejects(prisma.$transaction(async tx => {
    await deliverScheduledMessage(tx, input)
    throw new Error('simulate restart before commit')
  }))
  assert.equal(await prisma.message.count({ where: { threadId: thread.id } }), 0)
  assert.equal((await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: receipt.id } })).status, 'pending')
  const racing = await Promise.allSettled([
    prisma.$transaction(tx => deliverScheduledMessage(tx, input)),
    prisma.$transaction(tx => deliverScheduledMessage(tx, input)),
  ])
  assert.equal(racing.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(await prisma.message.count({ where: { threadId: thread.id } }), 1)
  const message = await prisma.message.findFirstOrThrow({ where: { threadId: thread.id }, include: { basisScopes: true } })
  assert.equal(message.content, input.message.content)
  assert.equal(message.role, 'assistant')
  assert.equal(message.agentId, agent.id)
  assert.equal(message.basisScopes.length, 1)
  const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `scheduled-message:${message.id}` } })
  assert.deepEqual(job.payload, { messageId: message.id })
  const published: unknown[] = []
  await publishScheduledMessage(prisma, { publishWs: async (_scopes, event) => { published.push(event) } }, message.id)
  assert.equal(published.length, 1)
  assert.equal((published[0] as { ts: string }).ts, message.createdAt.toISOString())
  await prisma.realtimeEvent.create({ data: { organizationId: organization.id, channelId: channel.id,
    eventType: 'message.new', payload: {}, idempotencyKey: `scheduled-message:${message.id}` } })
  await publishScheduledMessage(prisma, { publishWs: async () => { throw new Error('must not republish') } }, message.id)
  assert.equal(JSON.stringify(published).includes('Dobré'), false)
  const delivered = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: receipt.id } })
  assert.equal(delivered.status, 'delivered')
  assert.deepEqual(delivered.result, { messageId: message.id })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const now = new Date()
  const due = new Date(now.getTime() + 60_000)
  const once = await prisma.agentTrigger.create({ data: {
    agentId: agent.id, type: 'scheduled', targetChannelId: channel.id, targetThreadId: thread.id,
    nextRunAt: due, config: { createdViaTool: true, mode: 'once', at: due.toISOString(),
      scheduledMessage: { content: 'Tomorrow morning', basis: [], privateSources: [] } },
  } })
  await sweepDueScheduledTriggers(prisma, { limit: 10, now })
  assert.equal(await prisma.message.count({ where: { threadId: thread.id } }), 1, 'no message before due time')
  await Promise.all([
    sweepDueScheduledTriggers(prisma, { limit: 10, now: new Date(due.getTime() + 3600_000) }),
    sweepDueScheduledTriggers(prisma, { limit: 10, now: new Date(due.getTime() + 3600_000) }),
  ])
  assert.equal(await prisma.message.count({ where: { threadId: thread.id } }), 2, 'one overdue occurrence after restart')
  assert.equal(await prisma.run.count({ where: { triggerId: once.id } }), 0, 'delivery does not invoke a model')
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: once.id } })).nextRunAt, null)
  await sweepDueScheduledTriggers(prisma, { limit: 10, now: new Date(due.getTime() + 7200_000) })
  assert.equal(await prisma.message.count({ where: { threadId: thread.id } }), 2, 'one-off cannot repeat')
  const quietId = randomUUID()
  await prisma.$transaction(tx => persistScheduledAgentMessage(tx, {
    messageId: quietId, agentId: agent.id, channelId: channel.id, threadId: thread.id,
    organizationId: organization.id, message: { content: 'Quiet update', basis: [], privateSources: [] },
    push: 'none',
  }))
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `push:${quietId}` } }), 0)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `scheduled-message:${quietId}` } }), 1)
  assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: quietId } })).content, 'Quiet update')

  // A pre-migration worker committed the exact message, then died before
  // cadence settlement. Revision zero must still find that original receipt.
  const legacy = await prisma.agentTrigger.create({ data: {
    agentId: agent.id, type: 'scheduled', targetChannelId: channel.id, targetThreadId: thread.id,
    nextRunAt: now, config: { createdViaTool: true, mode: 'once', at: now.toISOString(),
      scheduledMessage: { content: 'Already posted', basis: [], privateSources: [] } },
  } })
  const legacyReceipt = await prisma.agentTriggerDelivery.create({ data: { triggerId: legacy.id,
    dedupeKey: `scheduled:${legacy.id}:${now.toISOString()}` } })
  await prisma.$transaction(tx => deliverScheduledMessage(tx, { ...input,
    trigger: { ...input.trigger, id: legacy.id }, deliveryId: legacyReceipt.id,
    message: { content: 'Already posted', basis: [], privateSources: [] } }))
  const beforeRecovery = await prisma.message.count({ where: { threadId: thread.id } })
  await sweepDueScheduledTriggers(prisma, { limit: 10, now: new Date(now.getTime() + 1000) })
  assert.equal(await prisma.message.count({ where: { threadId: thread.id } }), beforeRecovery)
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: legacy.id } }), 1)
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: legacy.id } })).nextRunAt, null)
})
