import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { runDatabaseTest } from './support.js'
import { deliverScheduledMessage, publishScheduledMessage } from '../../src/control/scheduled-message.js'

runDatabaseTest('exact scheduled delivery is atomic with its receipt and publishing outbox', async (t) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: 'Scheduled message test' } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const channel = await prisma.channel.create({ data: { label: 'scheduled',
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
  assert.equal(JSON.stringify(published).includes('Dobré'), false)
  const delivered = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: receipt.id } })
  assert.equal(delivered.status, 'delivered')
  assert.deepEqual(delivered.result, { messageId: message.id })
  await prisma.queueJob.delete({ where: { id: job.id } })
})
