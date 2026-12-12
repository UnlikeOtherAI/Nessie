import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { registerOutboxFollowupRoute } from '../src/routes/comms/outbox-followup.js'
import { commsRouteDeps, enableCommsMonitor, withFixture } from './comms-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('an agent request can prepare a threaded follow-up only with the complete transport context', async () => {
  await withFixture(async ({ prisma, organizationId, teamId, conversationId, streamId, endpointId }) => {
    const agent = await prisma.agent.create({ data: { organizationId, name: 'Sales' } })
    const request = await prisma.outboxRequest.create({ data: { organizationId, teamId, agentId: agent.id,
      title: 'Arrange a call' } })
    const anchor = await prisma.commsMessage.create({ data: { conversationId, streamId, kind: 'inbound',
      body: 'Can we talk tomorrow?', occurredAt: new Date() } })
    const context = await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId } })
    const data = { organizationId, teamId, endpointId, requestId: request.id, channel: 'email',
      recipientAddress: 'customer@example.test', recipientName: 'Customer', reason: 'Arrange a call',
      body: 'Does Thursday suit you?', agentBody: 'Does Thursday suit you?',
      followupConversationId: conversationId, followupStreamId: streamId, followupAnchorMessageId: anchor.id,
      followupConversationRevision: context.revision, followupSendFenceRevision: context.sendFenceRevision }
    await assert.rejects(prisma.outboxItem.create({ data: { ...data, followupAnchorMessageId: null } }))
    const saved = await prisma.outboxItem.create({ data })
    assert.equal(saved.requestId, request.id)
    assert.equal(saved.preparedByUserId, null)
    assert.equal(saved.followupAnchorMessageId, anchor.id)
  })
})

databaseTest('human follow-ups retain their reviewed context and replay only for the authorized caller', async () => {
  await withFixture(async fixture => {
    const { prisma, endpointId, conversationId, streamId, memberId } = fixture
    await enableCommsMonitor(fixture)
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { status: 'active' } })
    await prisma.commsConversation.update({ where: { id: conversationId },
      data: { assignedUserId: memberId, state: 'needs_reply' } })
    const inbound = await prisma.commsMessage.create({ data: { conversationId, streamId, kind: 'inbound',
      body: 'When can we meet?', salesInboundKind: 'customer', providerMessageId: randomUUID(),
      rfcMessageId: '<question@example.test>', occurredAt: new Date() } })
    await prisma.commsMessage.create({ data: { conversationId, streamId, kind: 'inbound', salesInboundKind: 'system',
      body: 'Automatic acknowledgement', providerMessageId: randomUUID(), rfcMessageId: '<auto@example.test>',
      occurredAt: new Date(inbound.occurredAt.getTime() + 500) } })
    const conversation = await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId } })
    const input = { streamId, inReplyToMessageId: inbound.id, expectedRevision: conversation.revision,
      expectedSendFenceRevision: conversation.sendFenceRevision, message: { body: 'Thursday works.' },
      idempotencyKey: randomUUID() }
    const app = Fastify()
    const origin = 'https://team.example.test'
    const deps = commsRouteDeps(fixture, memberId)
    registerOutboxFollowupRoute(app, { ...deps, allowedCorsOrigins: new Set([origin]),
      isJsonContentType: request => request.headers['content-type']?.startsWith('application/json') === true,
      parseHeaderValue: value => typeof value === 'string' ? value : undefined })
    const post = (payload = input, browserOrigin = origin) => app.inject({ method: 'POST',
      url: `/api/v1/comms/conversations/${conversationId}/outbox-drafts`, headers: { origin: browserOrigin }, payload })
    try {
      assert.equal((await post(input, 'https://foreign.example')).statusCode, 403)
      assert.equal((await post({ ...input, inReplyToMessageId: randomUUID() })).statusCode, 409)
      assert.equal((await post({ ...input, streamId: randomUUID() })).statusCode, 404)
      const [first, replay] = await Promise.all([post(), post()])
      assert.equal(first.statusCode, 200, first.body)
      assert.equal(replay.statusCode, 200, replay.body)
      const { id } = first.json().data
      assert.deepEqual(replay.json().data, { id })
      const row = await prisma.outboxItem.findUniqueOrThrow({ where: { id } })
      assert.equal(row.requestId, null)
      assert.equal(row.agentBody, null)
      assert.equal(row.contentAuthorKind, 'person')
      assert.equal(row.contentAuthorId, memberId)
      assert.equal(row.preparedByUserId, memberId)
      assert.equal(row.recipientAddress, 'customer@example.test')
      assert.equal(row.followupConversationId, conversationId)
      assert.equal(row.followupAnchorMessageId, inbound.id)
      assert.equal(row.followupSendFenceRevision, conversation.sendFenceRevision)
      assert.equal(row.status, 'to_review')
      assert.equal(await prisma.commsMessage.count({ where: { conversationId, kind: 'outbound' } }), 0)
      assert.equal((await post({ ...input, message: { body: 'Different' } })).statusCode, 409)
      const edit = { contentSession: randomUUID(), contentAuthorId: memberId, contentAuthorKind: 'person' }
      await prisma.outboxItem.update({ where: { id }, data: { ...edit, body: 'Friday instead.' } })
      const finalBody = 'Friday at noon instead.'
      await prisma.outboxItem.update({ where: { id }, data: { ...edit, body: finalBody } })
      await prisma.outboxItem.update({ where: { id }, data: { status: 'scheduled', scheduleId: randomUUID(),
        scheduledByUserId: memberId, scheduledFor: new Date(Date.now() + 60_000) } })
      await prisma.outboxItem.update({ where: { id }, data: { status: 'sending', sendingByUserId: memberId,
        sendKey: randomUUID() } })
      const sent = await prisma.outboxItem.update({ where: { id }, data: { status: 'sent', sentByUserId: memberId,
        sentAt: new Date() } })
      assert.equal(sent.pinnedContentVersion, 2)
      const versions = await prisma.outboxItemVersion.findMany({ where: { itemId: id }, orderBy: { version: 'asc' },
        select: { version: true, authorKind: true, authorId: true, body: true } })
      assert.deepEqual(versions, [
        { version: 1, authorKind: 'person', authorId: memberId, body: input.message.body },
        { version: 2, authorKind: 'person', authorId: memberId, body: finalBody },
      ])
      await assert.rejects(prisma.outboxItem.update({ where: { id }, data: { agentBody: 'Invented agent' } }),
        /outbox_item_origin/u)
      const newer = await prisma.commsMessage.create({ data: { conversationId, streamId, kind: 'inbound', body: 'A later question',
        salesInboundKind: 'customer', providerMessageId: randomUUID(), rfcMessageId: '<later@example.test>',
        occurredAt: new Date(inbound.occurredAt.getTime() + 1000) } })
      assert.equal((await post({ ...input, idempotencyKey: randomUUID() })).statusCode, 409)
      const current = await prisma.commsConversation.update({ where: { id: conversationId },
        data: { sendFenceRevision: { increment: 1 } } })
      assert.equal((await post({ ...input, inReplyToMessageId: newer.id, expectedRevision: current.revision,
        idempotencyKey: randomUUID() })).statusCode, 409)
      assert.deepEqual((await post()).json().data, { id })
      await prisma.commsEndpointGrant.delete({ where: { endpointId_userId: { endpointId, userId: memberId } } })
      assert.equal((await post()).statusCode, 404)
      assert.equal(await prisma.outboxItem.count({ where: { followupConversationId: conversationId } }), 1)
    } finally {
      await app.close()
    }
  })
})
