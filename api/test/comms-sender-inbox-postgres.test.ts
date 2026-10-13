import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { claimCommsReply, settleCommsReply, readCommsEmailCoverage, recoverCommsReply } from '@nessie/team-admin'
import { loadCommsSenderList } from '../src/services/comms/sender-list.js'
import { readCommsSender } from '../src/services/comms/sender-reader.js'
import { requestCommsSenderReply } from '../src/services/comms/sender-request.js'
import { actor, enableCommsMonitor, withFixture } from './comms-fixture.js'
import { registerCustomerCommsConversationRoutes } from '../src/routes/customer-comms-conversations.js'
import type { RouteDeps } from '../src/routes/types.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('only unreplied is a positive filter before sender grouping and preserves status and assignment', async () => {
  await withFixture(async (fixture) => {
    const { prisma, organizationId, teamId, endpointId, streamId, conversationId, memberId } = fixture
    await enableCommsMonitor(fixture)
    const at = new Date('2026-10-01T10:00:00Z')
    const identity = await prisma.commsContactIdentity.create({ data: {
      organizationId, teamId, provider: 'email', senderKey: 'mixed@example.test',
      firstSeenAt: at, lastSeenAt: at,
    } })
    await prisma.commsStream.update({ where: { id: streamId }, data: { identityId: identity.id } })
    await prisma.commsConversation.update({ where: { id: conversationId }, data: {
      state: 'resolved', assignedUserId: memberId, latestMessageAt: at, oldestNeedsReplyAt: null,
    } })
    const seeded = []
    for (const [index, state, unanswered] of [
      [0, 'waiting_on_customer', true], [1, 'waiting_on_customer', false], [2, 'needs_reply', true],
    ] as const) {
      const row = await prisma.commsConversation.create({ data: {
        organizationId, topic: `Reply filter ${index}`, state, assignedUserId: memberId,
        latestMessageAt: new Date(at.getTime() + (index + 1) * 60_000),
        oldestNeedsReplyAt: unanswered ? at : null,
      } })
      const sender = index === 0 ? identity : await prisma.commsContactIdentity.create({ data: {
        organizationId, teamId, provider: 'email', senderKey: `filter-${index}@example.test`,
        firstSeenAt: at, lastSeenAt: at,
      } })
      await prisma.commsStream.create({ data: { endpointId, identityId: sender.id,
        externalStreamId: randomUUID(), customerAddress: sender.senderKey,
        conversations: { create: { conversationId: row.id } } } })
      seeded.push(row.id)
    }
    const app = Fastify()
    registerCustomerCommsConversationRoutes(app, {
      prisma, requireActorContext: () => actor(organizationId, memberId), requireUserActor: () => true,
      encryptionKeyRing: 'isolated-test-encryption-key',
      config: { mode: 'local', integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
    } as unknown as RouteDeps)
    try {
      const list = async (query: string) => {
        const response = await app.inject({ method: 'GET', url: `/api/comms/conversations?view=mine&${query}` })
        assert.equal(response.statusCode, 200, response.body)
        return response.json().data.conversations as Array<{ id: string; conversationCount?: number }>
      }
      const ids = (rows: Array<{ id: string }>) => rows.map((row) => row.id).sort()
      assert.deepEqual(ids(await list('')), [conversationId, ...seeded].sort())
      assert.deepEqual(ids(await list('onlyUnreplied=false')), [conversationId, ...seeded].sort())
      assert.deepEqual(ids(await list('onlyUnreplied=true')), [seeded[0], seeded[2]].sort(),
        'an older unanswered message counts even in Waiting on customer')
      const all = await list('groupBy=sender')
      assert.equal(all.length, 3, 'off keeps the entirely replied sender')
      assert.equal(all.find((row) => row.id === seeded[0])?.conversationCount, 2, 'off includes the resolved source')
      const only = await list('groupBy=sender&onlyUnreplied=true')
      assert.deepEqual(ids(only), [seeded[0], seeded[2]].sort())
      assert.equal(only.find((row) => row.id === seeded[0])?.conversationCount, 1,
        'only qualifying conversations are grouped')
      assert.deepEqual(ids(await list('state=waiting_on_customer&onlyUnreplied=false')), seeded.slice(0, 2).sort())
      assert.deepEqual(ids(await list('state=waiting_on_customer&onlyUnreplied=true')), [seeded[0]])
      assert.deepEqual(ids(await list('state=open')), [...seeded].sort(), 'the open view includes replied and unreplied')
      assert.deepEqual(ids(await list('onlyUnreplied=false')), [conversationId, ...seeded].sort(),
        'switching off restores both kinds')
    } finally {
      await app.close()
    }
  })
})

databaseTest('sender projection groups before pagination and keeps its chronological history in the selected team', async () => {
  await withFixture(async (fixture) => {
    const { prisma, organizationId, teamId, endpointId, conversationId, streamId, memberId } = fixture
    await enableCommsMonitor(fixture)
    const contact = await prisma.commsContact.create({ data: { organizationId, teamId } })
    const identity = await prisma.commsContactIdentity.create({ data: {
      organizationId, teamId, contactId: contact.id, provider: 'email', providerScope: '', senderKey: 'customer@example.test', firstSeenAt: new Date(), lastSeenAt: new Date(),
    } })
    await prisma.commsStream.update({ where: { id: streamId }, data: { identityId: identity.id } })
    const earliest = new Date('2026-01-01T00:00:00Z')
    await prisma.commsConversation.update({ where: { id: conversationId }, data: { createdAt: earliest } })
    for (let index = 0; index < 55; index++) {
      const at = new Date(earliest.getTime() + index * 60_000)
      const conversation = await prisma.commsConversation.create({ data: { organizationId,
        topic: `Question ${index}`, state: 'needs_reply', latestMessageAt: at, oldestNeedsReplyAt: at } })
      const stream = await prisma.commsStream.create({ data: { endpointId, identityId: identity.id,
        externalStreamId: randomUUID(), customerAddress: identity.senderKey,
        conversations: { create: { conversationId: conversation.id } } } })
      await prisma.commsMessage.create({ data: { conversationId: conversation.id, streamId: stream.id,
        kind: 'inbound', body: `Email ${index}`, occurredAt: at, rfcMessageId: `<${index}@example.test>` } })
    }
    const page = await loadCommsSenderList(prisma, { organizationId }, 'waiting')
    assert.equal(page.groups.length, 1)
    assert.equal(page.groups[0]?.conversationIds.length, 56, 'the 51st conversation must not become another sender row')
    const viewer = actor(organizationId, memberId)
    const detail = await readCommsSender(prisma, viewer, { anchorId: conversationId, identityId: identity.id })
    assert(detail)
    assert.equal(detail.emailCount, 55)
    assert.equal(detail.messages.length, 55)
    assert.equal(detail.messages[0]?.body, 'Email 0')
    assert.equal(detail.messages.at(-1)?.body, 'Email 54')
    assert.equal(await readCommsSender(prisma, actor(organizationId, fixture.outsiderId), {
      anchorId: conversationId, identityId: identity.id,
    }), null, 'another org administrator cannot bypass selected-team membership')
    assert.equal(await readCommsSender(prisma, actor(organizationId, memberId, randomUUID()), {
      anchorId: conversationId, identityId: identity.id,
    }), null)
    const agent = await prisma.agent.create({ data: { organizationId, teamId, name: 'Support',
      visibility: 'team', agentKind: 'shared' } })
    await prisma.commsEndpointAgentAccess.create({ data: { organizationId, endpointId, agentId: agent.id,
      mode: 'draft', grantedByUserId: memberId } })
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { status: 'active' } })
    const selected = [detail.messages[2]!.id, detail.messages[0]!.id]
    const input = { content: 'tyhle dva maily pls odpověz každý zvlášť', clientMessageId: randomUUID(),
      selection: { kind: 'selected' as const, messageIds: selected } }
    const result = await requestCommsSenderReply(prisma, viewer, detail.messages[2]!.conversationId, identity.id, input)
    assert(result)
    const posted = await prisma.message.findUniqueOrThrow({ where: { id: result.messageId } })
    const metadata = posted.metadata as { clientsEmailRequest: { references: Array<{ messageId: string }> } }
    assert.deepEqual(metadata.clientsEmailRequest.references.map((reference) => reference.messageId), selected)
    const replay = await requestCommsSenderReply(prisma, viewer, conversationId, identity.id, input)
    assert.equal(replay?.messageId, result.messageId, 'different sender doorways share the stable request thread')
    assert.equal(await prisma.message.count({
      where: { threadId: result.threadId, clientMessageId: input.clientMessageId },
    }), 1)
    const all = await requestCommsSenderReply(prisma, viewer, conversationId, identity.id, {
      content: 'Look into all their emails and prepare replies.', clientMessageId: randomUUID(), selection: { kind: 'all' },
    })
    assert(all)
    const allPost = await prisma.message.findUniqueOrThrow({ where: { id: all.messageId } })
    assert.equal((allPost.metadata as typeof metadata).clientsEmailRequest.references.length, 55)
    await prisma.commsEndpointAgentAccess.delete({ where: { endpointId_agentId: { endpointId, agentId: agent.id } } })
    const nextAgent = await prisma.agent.create({ data: { organizationId, teamId, name: 'New Support',
      visibility: 'team', agentKind: 'shared' } })
    await prisma.commsEndpointAgentAccess.create({ data: { organizationId, endpointId, agentId: nextAgent.id,
      mode: 'draft', grantedByUserId: memberId } })
    const freshInput = { ...input, clientMessageId: randomUUID() }
    const fresh = await requestCommsSenderReply(prisma, viewer, conversationId, identity.id, freshInput)
    assert.equal(fresh?.threadId, result.threadId, 'a changed responder reuses the original activity thread')
    assert.equal((await prisma.thread.findUniqueOrThrow({ where: { id: result.threadId } })).agentId, nextAgent.id)
    assert.equal((await requestCommsSenderReply(prisma, viewer, conversationId, identity.id, freshInput))?.messageId,
      fresh?.messageId)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `orchestrate:${fresh!.messageId}` } }), 1,
      'the new responder receives one durable wake, including after a retried instruction')
    await prisma.commsEndpointAgentAccess.delete({ where: {
      endpointId_agentId: { endpointId, agentId: nextAgent.id },
    } })
    assert.equal((await requestCommsSenderReply(prisma, viewer, conversationId, identity.id, input))?.messageId,
      result.messageId, 'a lost response is recoverable after the agent grant changed')
    await assert.rejects(requestCommsSenderReply(prisma, viewer, conversationId, identity.id, {
      ...input, clientMessageId: randomUUID(),
    }))
    assert.equal(await prisma.mailboxSendAction.count({ where: { connectionId: fixture.mailboxId } }), 0)
  })
})

databaseTest('a changed secondary thread refuses the whole claim and recovery releases every covered stream', async () => {
  await withFixture(async (fixture) => {
    const { prisma, organizationId, teamId, endpointId, streamId, conversationId, memberId } = fixture
    const contact = await prisma.commsContact.create({ data: { organizationId, teamId } })
    const identity = await prisma.commsContactIdentity.create({ data: { organizationId, teamId, contactId: contact.id,
      provider: 'email', senderKey: 'customer@example.test', firstSeenAt: new Date(), lastSeenAt: new Date() } })
    await prisma.commsStream.update({ where: { id: streamId }, data: { identityId: identity.id } })
    const second = await prisma.commsConversation.create({ data: { organizationId, topic: 'Second question', state: 'needs_reply' } })
    const stream = await prisma.commsStream.create({ data: { endpointId, identityId: identity.id,
      customerAddress: identity.senderKey, externalStreamId: randomUUID(),
      conversations: { create: { conversationId: second.id } } } })
    const messages = []
    for (const source of [{ conversationId, streamId }, { conversationId: second.id, streamId: stream.id }]) {
      messages.push(await prisma.commsMessage.create({ data: { ...source, kind: 'inbound', body: 'Please answer',
        occurredAt: new Date(), rfcMessageId: `${randomUUID()}@example.test` } }))
    }
    const read = () => readCommsEmailCoverage(prisma, { organizationId, endpointId, conversationId, streamId,
      messageId: messages[0]!.id, messageIds: messages.map((message) => message.id) })
    const original = await read()
    assert(original)
    const input = { organizationId, endpointId, conversationId, streamId, inReplyToMessageId: messages[0]!.id,
      idempotencyKey: randomUUID(), body: 'The combined answer', expectedRevision: 1, expectedSendFenceRevision: 1,
      author: { kind: 'person' as const, userId: memberId },
      coveredMessageIds: original.coverage.messageIds, replyCoverage: original.coverage }
    await prisma.commsConversation.update({ where: { id: second.id }, data: { revision: 2 } })
    assert.equal(await claimCommsReply(prisma, input), 'changed')
    assert.equal((await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId } })).revision, 1)
    assert.equal(await prisma.commsMessage.count({ where: { clientRequestId: input.idempotencyKey } }), 0)
    const current = await read()
    assert(current)
    assert.equal(await claimCommsReply(prisma, { ...input, replyCoverage: current.coverage }), 'claimed')
    const recovered = await recoverCommsReply(prisma, input.idempotencyKey, new Date(Date.now() + 180_000))
    assert.equal(recovered, 'failed', 'an un-dispatched lost process expires through normal recovery')
    const held = await prisma.commsStream.count({
      where: { id: { in: [streamId, stream.id] }, sendClaimId: { not: null } },
    })
    assert.equal(held, 0)
    assert.equal(await prisma.commsMessage.count({ where: { id: { in: messages.map((message) => message.id) },
      OR: [{ repliedAt: { not: null } }, { replyClaimId: { not: null } }] } }), 0)
  })
})

databaseTest('an explicit reply settles its selected older emails and leaves the fourth obligation open', async () => {
  await withFixture(async (fixture) => {
    const { prisma, organizationId, conversationId, streamId, endpointId, memberId } = fixture
    const messages = []
    for (let index = 0; index < 4; index++) messages.push(await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'inbound', body: `Email ${index}`, occurredAt: new Date(1_800_000_000_000 + index * 1000),
    } }))
    const idempotencyKey = randomUUID()
    const result = await claimCommsReply(prisma, { organizationId, conversationId, streamId, endpointId,
      inReplyToMessageId: messages[0]!.id, coveredMessageIds: messages.slice(0, 3).map((message) => message.id),
      idempotencyKey, body: 'The combined answer', expectedRevision: 1, expectedSendFenceRevision: 1,
      author: { kind: 'person', userId: memberId } })
    assert.equal(result, 'claimed')
    await prisma.$transaction((tx) => settleCommsReply(tx, { clientRequestId: idempotencyKey, deliveryState: 'sent' }))
    const rows = await prisma.commsMessage.findMany({ where: { id: { in: messages.map((message) => message.id) } },
      orderBy: { occurredAt: 'asc' } })
    assert(rows.slice(0, 3).every((row) => row.repliedAt))
    assert.equal(rows[3]?.repliedAt, null)
    assert.equal((await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId } })).state, 'needs_reply')
  })
})

databaseTest('an unrelated historical mailbox cannot block a selected authorized email', async () => {
  await withFixture(async (fixture) => {
    const { prisma, organizationId, teamId, memberId } = fixture
    const contact = await prisma.commsContact.create({ data: { organizationId, teamId } })
    const identity = await prisma.commsContactIdentity.create({ data: { organizationId, teamId, contactId: contact.id,
      provider: 'email', senderKey: 'customer@example.test', firstSeenAt: new Date(), lastSeenAt: new Date() } })
    await prisma.commsStream.update({ where: { id: fixture.streamId }, data: { identityId: identity.id } })
    const mailbox = await prisma.mailboxConnection.create({ data: { organizationId, teamId, label: 'Current support',
      address: `current-${randomUUID()}@example.test`, username: 'current', imapHost: 'mail.example.test', imapPort: 993,
      smtpHost: 'mail.example.test', smtpPort: 465, status: 'active' } })
    const endpoint = await prisma.commsEndpoint.create({ data: { organizationId, teamId, provider: 'email',
      externalAccountId: mailbox.id, mailboxConnectionId: mailbox.id, label: 'Current support', address: mailbox.address,
      status: 'active', monitorUserId: memberId,
      grants: { create: { userId: memberId, role: 'manager', grantedByUserId: memberId } } } })
    const agent = await prisma.agent.create({ data: { organizationId, teamId, visibility: 'team',
      agentKind: 'shared', name: 'Current Support' } })
    await prisma.commsEndpointAgentAccess.create({ data: { organizationId, endpointId: endpoint.id,
      agentId: agent.id, mode: 'draft', grantedByUserId: memberId } })
    const conversation = await prisma.commsConversation.create({ data: { organizationId, topic: 'Current question' } })
    const stream = await prisma.commsStream.create({ data: { endpointId: endpoint.id, identityId: identity.id,
      customerAddress: identity.senderKey, externalStreamId: randomUUID(),
      conversations: { create: { conversationId: conversation.id } } } })
    const email = await prisma.commsMessage.create({ data: { conversationId: conversation.id, streamId: stream.id,
      kind: 'inbound', body: 'Please reply to this email', occurredAt: new Date() } })
    const viewer = actor(organizationId, memberId)
    const history = await readCommsSender(prisma, viewer, { anchorId: fixture.conversationId, identityId: identity.id })
    assert.equal(history?.replyTargets[0]?.endpointId, endpoint.id)
    const request = await requestCommsSenderReply(prisma, viewer, fixture.conversationId, identity.id, {
      content: 'Prepare a reply to this one.', clientMessageId: randomUUID(), agentEndpointId: endpoint.id,
      selection: { kind: 'selected', messageIds: [email.id] },
    })
    assert(request, 'the historical mailbox has no handling grant or agent, but selected current mail does')
    const oldSource = await prisma.commsConversation.findUniqueOrThrow({ where: { id: fixture.conversationId } })
    const selectedSource = await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversation.id } })
    assert.equal(oldSource.agentThreadId, null)
    assert.equal(selectedSource.agentThreadId, request.threadId)
  })
})
