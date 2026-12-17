import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { sweepDueScheduledTriggers } from '../../src/control/trigger-scheduler.js'
import { PrismaClient } from '@prisma/client'
import { runDatabaseTest } from './support.js'
import { persistAgentNoticeMessage } from '@nessie/team-admin/agent-notice-message'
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
  const input = { trigger: { id: trigger.id, agentId: agent.id, targetChannelId: channel.id }, runThreadId: thread.id,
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
})

// A code-written reply (a ticket work card's news) announces its root's reply
// counts, unless it is restricted: those counts are metadata of a withheld row,
// and only its readers refetch them (deepwater-announce.ts's rule).
runDatabaseTest('a code-written reply announces its root\'s counts only when it is not restricted', async (t) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: 'Notice reply test' } })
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
  const channel = await prisma.channel.create({ data: { label: 'notices', slug: `notices-${randomUUID()}`,
    organizationId: organization.id, projectId: project.id, teamId: team.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { name: 'Notifier', organizationId: organization.id,
    projectId: project.id, teamId: team.id } })
  const root = await prisma.message.create({ data: { threadId: thread.id, role: 'assistant', agentId: agent.id,
    content: 'Started work' } })
  const reply = async (basis: Array<{ scopeType: string; scopeId: string }>) => {
    const messageId = randomUUID()
    await prisma.$transaction(tx => persistAgentNoticeMessage(tx, { messageId, agentId: agent.id, channelId: channel.id,
      threadId: thread.id, organizationId: organization.id, content: 'Finished work', basis, privateSources: [],
      rootMessageId: root.id, push: 'none' }))
    const events: Array<{ event: string }> = []
    await publishScheduledMessage(prisma, { publishWs: async (_scopes, event) => { events.push(event) } }, messageId)
    return events.map(event => event.event)
  }
  const open = await reply([])
  assert.ok(open.includes('message.reply.meta'), open.join(','))
  const restricted = await reply([{ scopeType: 'project', scopeId: project.id }])
  assert.equal(restricted.includes('message.reply.meta'), false, restricted.join(','))
  assert.equal(restricted.length, 1, 'the reply itself is still announced')
})
