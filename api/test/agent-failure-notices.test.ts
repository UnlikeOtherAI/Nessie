import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AgentMessagePageSchema, StreamDoneEventSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { getAgentCommunication, listAgentConversationsForUser } from '@nessie/team-admin'
import { loadAgentMessages } from '../src/services/agent-message-history.js'
import { searchMessages } from '../src/services/message-search.js'
import { seed } from './disclosure-read-fixtures.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('failure keys retain their structure through authorized previews, history and mailbox replies', async t => {
  const prisma = new PrismaClient()
  const fixture = await seed(prisma, randomUUID())
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [fixture.insiderId, fixture.outsiderId] } } })
    await prisma.$disconnect()
  })
  await prisma.agentBinding.create({ data: { agentId: fixture.agentId, channelId: fixture.channelId } })
  await prisma.organizationMember.updateMany({
    where: { organizationId: fixture.organizationId, userId: fixture.outsiderId }, data: { role: 'owner' },
  })
  const notice = { key: 'provider_rejected' as const, provider: 'openrouter', model: 'example/model' }
  const message = await prisma.message.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, role: 'assistant', content: notice.key,
    metadata: { agentFailureNotice: notice }, createdAt: new Date('2026-10-12T10:00:00Z'),
  } })
  const visibility = {
    organizationId: fixture.organizationId, teamId: fixture.teamId,
    uoaIdentity: undefined, userId: fixture.outsiderId,
  }
  const conversations = () => listAgentConversationsForUser(prisma, { ...visibility, agentId: fixture.agentId })
  const history = () => loadAgentMessages(prisma, fixture.agentId, {
    cursorSecret: 'notice-history-test', limit: 25, visibility,
  })
  let conversation = (await conversations())?.data.find(row => row.id === fixture.threadId)
  assert.equal(conversation?.lastMessagePreview, '')
  assert.deepEqual(conversation?.lastMessageNotice, notice)
  let messages = AgentMessagePageSchema.parse((await history()).data).items
  assert.equal(messages[0]?.fullContent, 'provider_rejected')
  assert.deepEqual(messages[0]?.notice, notice)
  const stream = StreamDoneEventSchema.parse({
    runId: randomUUID(), messageId: message.id, content: message.content, metadata: message.metadata,
  })
  assert.deepEqual(stream.metadata, { agentFailureNotice: notice })

  const runNotice = { version: 1 as const, key: 'paused' as const, partial: true, continuable: true }
  const partial = await prisma.message.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, role: 'assistant', content: 'Výsledek zůstává přesně tento.',
    metadata: { runStop: { notice: runNotice } }, createdAt: new Date('2026-10-12T10:00:01Z'),
  } })
  const partialConversation = (await conversations()).data.find(row => row.id === fixture.threadId)
  assert.equal(partialConversation?.lastMessagePreview, partial.content)
  assert.deepEqual(partialConversation?.lastMessageNotice, runNotice)
  assert.deepEqual((await history()).data.items.find(row => row.messageId === partial.id)?.notice, runNotice)

  const delegated = await prisma.message.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, role: 'user', content: 'Delegated original words.',
    metadata: { delegatedByAgentId: fixture.agentId, delegatedFromRunId: randomUUID(), runStop: { notice: runNotice } },
    createdAt: new Date('2026-10-12T10:00:02Z'),
  } })
  const delegatedConversation = (await conversations()).data.find(row => row.id === fixture.threadId)
  assert.equal(delegatedConversation?.lastMessagePreview, delegated.content)
  assert.deepEqual(delegatedConversation?.lastMessageNotice, runNotice)
  assert.deepEqual((await history()).data.items.find(row => row.messageId === delegated.id)?.notice, runNotice)

  // A role guard preserves human-authored text even if it carries notice-shaped metadata.
  const human = await prisma.message.create({ data: {
    agentId: fixture.agentId, userId: fixture.insiderId, threadId: fixture.threadId,
    role: 'user', content: 'provider_rejected', metadata: { agentFailureNotice: notice },
    createdAt: new Date('2026-10-12T10:01:00Z'),
  } })
  conversation = (await conversations())?.data.find(row => row.id === fixture.threadId)
  assert.equal(conversation?.lastMessagePreview, 'provider_rejected')
  assert.equal(conversation?.lastMessageNotice, undefined)
  messages = (await history()).data.items
  assert.equal(messages.find(row => row.messageId === human.id)?.notice, undefined)

  // The notice must not reveal that a restricted newest reply exists in a list.
  const restricted = await prisma.message.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, role: 'assistant', content: 'local_receipt_missing',
    metadata: { agentFailureNotice: { key: 'local_receipt_missing' } },
    createdAt: new Date('2026-10-12T10:02:00Z'),
    basisScopes: { create: {
      organizationId: fixture.organizationId, scopeType: 'user', scopeId: fixture.insiderId,
    } },
  } })
  conversation = (await conversations())?.data.find(row => row.id === fixture.threadId)
  assert.equal(conversation?.lastMessagePreview, null)
  assert.equal(conversation?.lastMessageNotice, undefined)
  assert.ok(!(await history()).data.items.some(row => row.messageId === restricted.id))
  const actor: AuthorizedActionContext = {
    actor: { actorId: fixture.outsiderId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: fixture.organizationId, teamId: fixture.teamId },
    actionContext: { requestId: randomUUID() },
  }
  const keyedSearch = await searchMessages(prisma, { ...visibility, sourceActor: actor, query: 'provider_rejected' })
  assert.equal(keyedSearch.find(row => row.id === message.id)?.snippet, '')
  assert.deepEqual(keyedSearch.find(row => row.id === message.id)?.notice, notice)
  assert.equal(keyedSearch.find(row => row.id === human.id)?.snippet, human.content)
  assert.equal(keyedSearch.find(row => row.id === human.id)?.notice, undefined)
  const partialSearch = await searchMessages(prisma, { ...visibility, sourceActor: actor, query: 'tento' })
  assert.equal(partialSearch.find(row => row.id === partial.id)?.snippet, partial.content)
  assert.deepEqual(partialSearch.find(row => row.id === partial.id)?.notice, runNotice)
  const restrictedSearch = await searchMessages(prisma, { ...visibility, sourceActor: actor, query: 'local_receipt_missing' })
  assert.ok(!restrictedSearch.some(row => row.id === restricted.id))
  const otherTeam = await loadAgentMessages(prisma, fixture.agentId, {
    cursorSecret: 'notice-history-test', limit: 25, visibility: { ...visibility, teamId: randomUUID() },
  })
  assert.deepEqual(otherTeam.data.items, [])

  const mailbox = await prisma.agentMailboxMessage.create({ data: {
    organizationId: fixture.organizationId, fromAgentId: fixture.agentId, toAgentId: fixture.agentId,
    threadId: fixture.threadId, channelId: fixture.channelId, subject: 'Notice exchange', body: 'Please run this.',
  } })
  const trigger = await prisma.message.create({ data: {
    threadId: fixture.threadId, role: 'system', content: 'Mailbox directive',
    clientMessageId: `mailbox:${mailbox.id}`,
  } })
  const run = await prisma.run.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, triggerMessageId: trigger.id, status: 'failed',
  } })
  await prisma.message.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, role: 'assistant', content: notice.key,
    metadata: { agentFailureNotice: notice }, clientMessageId: `run-reply:${run.id}`,
  } })
  const exchange = await getAgentCommunication(prisma, actor, fixture.agentId, `mailbox:${mailbox.id}`)
  assert.equal(exchange?.lastMessagePreview, '')
  assert.deepEqual(exchange?.lastMessageNotice, notice)
  assert.deepEqual(exchange?.messages.at(-1)?.notice, notice)
})
