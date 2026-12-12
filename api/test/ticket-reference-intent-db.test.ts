import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { appFor, cleanupWaitingCard, queuedKeys, seedWaitingCard } from './agent-card-waiting-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
databaseTest('ticket intents stay under their source, address its author, and leave another waiting card open', async t => {
  const prisma = new PrismaClient()
  const seed = await seedWaitingCard(prisma, {})
  const app = appFor(prisma, seed, [])
  t.after(async () => {
    await app.close()
    await cleanupWaitingCard(prisma, seed)
    await prisma.$disconnect()
  })
  const ticket = await prisma.task.create({ data: { title: 'Review invoice', organizationId: seed.organization.id,
    teamId: seed.team.id } })
  const privateProject = await prisma.project.create({ data: { name: 'Private project', teamId: seed.team.id,
    organizationId: seed.organization.id } })
  const { id: privateTicketId } = await prisma.task.create({ data: { title: 'Private invoice',
    organizationId: seed.organization.id, projectId: privateProject.id } })
  const source = await prisma.message.create({ data: {
    threadId: seed.thread.id, role: 'assistant', agentId: seed.agent.id, content: 'Tickets',
    metadata: { taskListPresentation: { schemaVersion: 1, taskIds: [ticket.id, privateTicketId] } },
  } })
  const url = `/api/v1/messaging/threads/${seed.thread.id}/messages`
  const intent = { action: 'explain', messageId: source.id, taskIds: [ticket.id] }
  const body = { clientMessageId: randomUUID(), ticketReference: intent, rootMessageId: source.id, content: 'Explain priority' }
  const post = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url, payload })
  assert.equal((await post({ ...body, clientMessageId: 'ticket:' + '0'.repeat(64), ticketReference: undefined,
    rootMessageId: undefined })).statusCode, 409)
  assert.equal((await post({ ...body, rootMessageId: undefined })).statusCode, 400)
  assert.equal((await post({ ...body, rootMessageId: seed.cardMessage.id })).statusCode, 409)
  assert.equal((await post({ ...body, ticketReference: { ...intent, taskIds: [privateTicketId] } })).statusCode, 409)
  assert.equal((await post({ ...body, ticketReference: { ...intent, taskIds: [randomUUID()] } })).statusCode, 409)

  const first = await post(body)
  assert.equal(first.statusCode, 201, first.body)
  const receipt = first.json().data.message
  assert.equal(receipt.rootMessageId, source.id)
  assert.deepEqual(receipt.metadata.ticketReference, intent)
  assert.deepEqual(receipt.metadata.mentions.agentMentions, [{ type: 'agent', agentId: seed.agent.id }])
  assert.deepEqual(await queuedKeys(prisma, seed), [`orchestrate:${receipt.id}`])
  const replay = await post(body)
  assert.equal(replay.statusCode, 200, replay.body)
  assert.equal(replay.json().data.message.id, receipt.id)
  assert.equal((await post({ ...body, ticketReference: { ...intent, action: 'send' } })).statusCode, 409)

  // Another agent posts a shortlist inside an existing reply thread.
  const second = await prisma.agent.create({ data: { name: 'Auditor', organizationId: seed.organization.id,
    projectId: seed.channel.projectId, teamId: seed.team.id } })
  await prisma.agentBinding.create({ data: { channelId: seed.channel.id, agentId: second.id } })
  const nested = await prisma.message.create({ data: { role: 'assistant', agentId: second.id, content: 'Shortlist',
    threadId: seed.thread.id, rootMessageId: seed.trigger.id,
    metadata: { taskListPresentation: { schemaVersion: 1, taskIds: [ticket.id] } } } })
  const sent = await post({ ...body, clientMessageId: randomUUID(), rootMessageId: seed.trigger.id,
    ticketReference: { ...intent, messageId: nested.id, action: 'send' } })
  assert.equal(sent.statusCode, 201, sent.body)
  const message = sent.json().data.message
  assert.equal(message.rootMessageId, seed.trigger.id)
  const wake = await prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `orchestrate:${message.id}` } })
  const payload = wake.payload as { agentMentions: { agentId: string }[]; channelAgents: { id: string }[] }
  assert.deepEqual(payload.agentMentions.map(mention => mention.agentId), [second.id])
  assert.deepEqual(payload.channelAgents.map(agent => agent.id), [second.id])
  // Losing access after acceptance must neither duplicate the receipt nor authorize a fresh question.
  await prisma.task.update({ where: { id: ticket.id }, data: { projectId: privateProject.id, teamId: null } })
  const recovered = await post(body)
  assert.equal(recovered.statusCode, 200, recovered.body)
  assert.equal(recovered.json().data.message.id, receipt.id)
  assert.equal((await post({ ...body, clientMessageId: randomUUID() })).statusCode, 409)
  const originalDelivery = { threadId: seed.thread.id, clientMessageId: body.clientMessageId }
  assert.equal(await prisma.message.count({ where: originalDelivery }), 1)
  assert.equal((await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.card.id } })).status, 'open')
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: seed.run.id } })).status, 'waiting_input')
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: seed.run.id } }), 0)
})
