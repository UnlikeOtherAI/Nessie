import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  AgentCommunicationCursorError, getAgentCommunication, listAgentCommunications,
} from '@nessie/team-admin'

import { seed } from './disclosure-read-fixtures.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('agent communication history pages full authorized briefs and returns without system prompts', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const fixture = await seed(prisma, suffix)
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [fixture.insiderId, fixture.outsiderId] } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.updateMany({
    where: { organizationId: fixture.organizationId, userId: fixture.outsiderId }, data: { role: 'owner' },
  })
  const actor: AuthorizedActionContext = {
    actor: { actorId: fixture.outsiderId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: fixture.organizationId, teamId: fixture.teamId },
    actionContext: { requestId: suffix },
  }
  const parent = await prisma.run.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, status: 'completed',
  } })
  const target = await prisma.run.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, status: 'completed',
  } })
  await prisma.message.create({ data: {
    threadId: fixture.threadId, role: 'system', content: `hidden-system-canary-${suffix}`,
  } })
  const longBrief = 'Plný autorizovaný úkol '.repeat(80)
  const result = 'Hotovo, všechny původní kroky jsou dokončené.'.repeat(30)
  const delegation = await prisma.agentDelegation.create({ data: {
    organizationId: fixture.organizationId, coordinatorAgentId: fixture.agentId, targetAgentId: fixture.agentId,
    rootRunId: parent.id, parentRunId: parent.id, targetRunId: target.id, kind: 'specialist',
    status: 'completed', correlationKey: suffix, depth: 1, brief: longBrief, resultText: result,
    actorContext: {}, returnThreadId: fixture.threadId, finishedAt: new Date(),
  } })
  const detail = await getAgentCommunication(prisma, actor, fixture.agentId, `delegation:${delegation.id}`)
  assert.deepEqual(detail?.messages.map((message) => message.content), [longBrief, result])
  assert.ok(!JSON.stringify(detail).includes('hidden-system-canary'))
  let capturedChannels: string[] = []
  await getAgentCommunication(prisma, actor, fixture.agentId, `delegation:${delegation.id}`, {
    onRead: (source) => { capturedChannels = source.channelIds },
  })
  assert.deepEqual(capturedChannels, [fixture.channelId])
  let mailboxId = ''
  for (let index = 0; index < 31; index++) {
    const mailbox = await prisma.agentMailboxMessage.create({ data: {
      organizationId: fixture.organizationId, fromAgentId: fixture.agentId, toAgentId: fixture.agentId,
      threadId: fixture.threadId, channelId: fixture.channelId, subject: `Update ${index}`,
      body: `Actual colleague update ${index}`,
    } })
    mailboxId = mailbox.id
  }
  const trigger = await prisma.message.create({ data: {
    threadId: fixture.threadId, role: 'system', content: 'Hidden mailbox prompt',
    clientMessageId: `mailbox:${mailboxId}`,
  } })
  const recipientRun = await prisma.run.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, triggerMessageId: trigger.id, status: 'completed',
  } })
  const actualReply = await prisma.message.create({ data: {
    threadId: fixture.threadId, agentId: fixture.agentId, role: 'assistant', content: 'Actual correlated reply',
    clientMessageId: `run-reply:${recipientRun.id}`,
  } })
  await prisma.message.create({ data: {
    threadId: fixture.threadId, agentId: fixture.agentId, role: 'assistant', content: 'Unrelated later message',
  } })
  const mailboxDetail = await getAgentCommunication(prisma, actor, fixture.agentId, `mailbox:${mailboxId}`)
  assert.deepEqual(mailboxDetail?.messages.map((message) => message.content), [
    'Actual colleague update 30', 'Actual correlated reply',
  ])
  const allIds: string[] = []
  let cursor: string | undefined
  do {
    const page = await listAgentCommunications(prisma, actor, fixture.agentId, {
      cursorSecret: suffix, cursor, limit: 7,
    })
    assert.ok(page)
    allIds.push(...page.data.items.map((item) => item.id))
    cursor = page.meta.nextCursor ?? undefined
  } while (cursor)
  assert.equal(allIds.length, 32)
  assert.equal(new Set(allIds).size, 32)
  const filtered = await listAgentCommunications(prisma, actor, fixture.agentId, {
    cursorSecret: suffix, q: 'Update 30',
  })
  assert.equal(filtered?.data.items.length, 1)
  const first = await listAgentCommunications(prisma, actor, fixture.agentId, { cursorSecret: suffix, limit: 1 })
  assert.ok(first?.meta.nextCursor)
  await assert.rejects(listAgentCommunications(prisma, actor, fixture.agentId, {
    cursorSecret: suffix, cursor: first.meta.nextCursor, q: 'different-search',
  }), AgentCommunicationCursorError)
  assert.equal(await getAgentCommunication(prisma, actor, fixture.agentId, 'delegation:------------------------------------'), null)
  const privateChannel = await prisma.channel.create({ data: {
    organizationId: fixture.organizationId, projectId: fixture.projectId, teamId: fixture.teamId,
    type: 'standard', visibility: 'private', label: 'private destination', slug: `private-${suffix.slice(0, 8)}`,
  } })
  const privateThread = await prisma.thread.create({ data: { channelId: privateChannel.id } })
  await prisma.run.update({ where: { id: target.id }, data: { threadId: privateThread.id } })
  assert.equal(await getAgentCommunication(prisma, actor, fixture.agentId, `delegation:${delegation.id}`), null)
  await prisma.run.update({ where: { id: target.id }, data: { threadId: fixture.threadId } })
  await prisma.agentDelegation.update({ where: { id: delegation.id }, data: {
    resultDisclosureBasis: [{ scopeType: 'channel', scopeId: privateChannel.id }],
    resultPrivateSources: [{ sourceChannelId: privateChannel.id, sourceAuthorUserId: fixture.insiderId }],
  } })
  assert.equal(await getAgentCommunication(prisma, actor, fixture.agentId, `delegation:${delegation.id}`), null)
  const deniedList = await listAgentCommunications(prisma, actor, fixture.agentId, { cursorSecret: suffix, q: 'Plný' })
  assert.deepEqual(deniedList?.data.items, [])
  await prisma.messageBasisScope.create({ data: {
    organizationId: fixture.organizationId, messageId: actualReply.id,
    scopeType: 'channel', scopeId: privateChannel.id,
  } })
  assert.equal(await getAgentCommunication(prisma, actor, fixture.agentId, `mailbox:${mailboxId}`), null)
  assert.equal(await getAgentCommunication(prisma, {
    ...actor, tenant: { ...actor.tenant, teamId: randomUUID() },
  }, fixture.agentId, `delegation:${delegation.id}`), null)
})

databaseTest('sender history includes delivered updates and excludes delegation-only General containers', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const fixture = await seed(prisma, suffix)
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [fixture.insiderId, fixture.outsiderId] } } })
    await prisma.$disconnect()
  })
  const { listAgentConversationsForUser } = await import('@nessie/team-admin')
  await prisma.agentBinding.create({ data: { agentId: fixture.agentId, channelId: fixture.channelId } })
  const recipient = await prisma.agent.create({ data: {
    organizationId: fixture.organizationId, projectId: fixture.projectId, teamId: fixture.teamId, name: 'Recipient',
  } })
  await prisma.agentBinding.create({ data: { agentId: recipient.id, channelId: fixture.channelId } })
  const targetThread = await prisma.thread.create({ data: {
    channelId: fixture.channelId, agentId: recipient.id, title: 'Recipient conversation',
  } })
  await prisma.message.create({ data: {
    threadId: targetThread.id, role: 'assistant', agentId: fixture.agentId, content: 'An authorized update',
    metadata: { agentConversationDelivery: {
      hop: 1, sourceThreadId: fixture.threadId, recipientAgentId: recipient.id,
    } },
  } })
  const delegatedThread = await prisma.thread.create({ data: {
    channelId: fixture.channelId, title: 'Delegated assignment',
  } })
  const parent = await prisma.run.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, status: 'completed',
  } })
  const delegation = await prisma.agentDelegation.create({ data: {
    organizationId: fixture.organizationId, rootRunId: parent.id, parentRunId: parent.id,
    coordinatorAgentId: fixture.agentId, targetAgentId: fixture.agentId, returnThreadId: fixture.threadId,
    kind: 'specialist', correlationKey: suffix, depth: 1, brief: 'Delegated work', actorContext: {},
  } })
  await prisma.run.create({ data: {
    agentId: fixture.agentId, threadId: delegatedThread.id, delegationInvocationId: delegation.id, status: 'completed',
  } })
  await prisma.message.create({ data: { threadId: delegatedThread.id, role: 'system', content: 'Hidden prompt' } })
  const page = await listAgentConversationsForUser(prisma, {
    agentId: fixture.agentId, organizationId: fixture.organizationId, teamId: fixture.teamId,
    userId: fixture.outsiderId, search: 'Recipient',
  })
  assert.ok(page?.data.some((row) => row.id === targetThread.id))
  const unfiltered = await listAgentConversationsForUser(prisma, {
    agentId: fixture.agentId, organizationId: fixture.organizationId,
    teamId: fixture.teamId, userId: fixture.outsiderId,
  })
  assert.ok(!unfiltered?.data.some((row) => row.id === delegatedThread.id))
  await prisma.agent.update({ where: { id: recipient.id }, data: {
    visibility: 'private', ownerUserId: fixture.insiderId,
  } })
  const recipientRevoked = await listAgentConversationsForUser(prisma, {
    agentId: fixture.agentId, organizationId: fixture.organizationId, teamId: fixture.teamId,
    userId: fixture.outsiderId, search: 'Recipient',
  })
  assert.deepEqual(recipientRevoked?.data, [])
  const oldHome = await prisma.channel.create({ data: {
    organizationId: fixture.organizationId, projectId: fixture.projectId, teamId: fixture.teamId,
    type: 'dm', visibility: 'private', label: 'Old private home',
  } })
  await prisma.agentBinding.create({ data: { agentId: fixture.agentId, channelId: oldHome.id } })
  await prisma.channelMember.create({ data: { channelId: oldHome.id, userId: fixture.outsiderId } })
  const oldThread = await prisma.thread.create({ data: { channelId: oldHome.id, agentId: fixture.agentId } })
  await prisma.message.create({ data: { threadId: oldThread.id, role: 'user', content: 'Earlier authorized work' } })
  await prisma.agent.update({ where: { id: fixture.agentId }, data: {
    visibility: 'private', ownerUserId: fixture.insiderId,
  } })
  const revoked = await listAgentConversationsForUser(prisma, {
    agentId: fixture.agentId, organizationId: fixture.organizationId, teamId: fixture.teamId,
    userId: fixture.outsiderId,
  })
  assert.equal(revoked, null)
})
