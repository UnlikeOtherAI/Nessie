import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  createChat,
  send,
  visitorConversation,
  websiteChatApp,
  withWebsiteChatFixture,
} from './website-chat-admin-fixture.js'

/*
 * A website chat inside the Clients machinery: the endpoint record every
 * Clients surface reads, and a person's reply to a visitor, which has no
 * provider to call and settles in the store with the event the widget polls
 * (docs/plans/2026-10-16-website-chat/api.md → Replies and events).
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('the endpoint record: replies while active, agents until removed, activated once installed', async () => {
  await withWebsiteChatFixture(async (fixture) => {
    const app = websiteChatApp(fixture, fixture.adminId)
    try {
      const endpointId = await createChat(app, { label: 'Website', domain: 'nessie.works' })
      const record = async () => {
        const listed = await app.inject({ method: 'GET', url: '/api/v1/comms/endpoints' })
        assert.equal(listed.statusCode, 200, listed.body)
        return listed.json().data.endpoints.find((endpoint: { id: string }) => endpoint.id === endpointId)
      }
      const fresh = await record()
      assert.deepEqual({
        provider: fresh.provider, address: fresh.address, canReply: fresh.canReply,
        repliesEnabled: fresh.repliesEnabled,
        canManage: fresh.canManage, canManageAgents: fresh.canManageAgents, canDisconnect: fresh.canDisconnect,
        canSync: fresh.canSync, health: fresh.health, activatedAt: fresh.activatedAt,
      }, {
        provider: 'web', address: 'nessie.works', canReply: true, repliesEnabled: true, canManage: true,
        canManageAgents: true, canDisconnect: false, canSync: false, health: 'healthy', activatedAt: null,
      })

      // The first allowed config load stamps both in one transaction (the public routes).
      const firstSeenAt = new Date('2026-10-16T09:00:00.000Z')
      await fixture.prisma.commsWebsiteChatWidget.update({ where: { endpointId }, data: { firstSeenAt } })
      await fixture.prisma.commsEndpoint.update({ where: { id: endpointId }, data: { senderActivatedAt: firstSeenAt } })
      const installed = await record()
      assert.equal(installed.activatedAt, firstSeenAt.toISOString(), 'installed is what makes it a channel')
      assert.equal(installed.canReply, true)

      const sync = await app.inject(send('POST', `/api/v1/comms/endpoints/${endpointId}/sync`, { history: false }))
      assert.deepEqual([sync.statusCode, sync.json().error.code], [409, 'PROVIDER_UNSUPPORTED'])

      await app.inject(send('DELETE', `/api/v1/comms/website-chat/${endpointId}`, { remove: true }))
      const removed = await record()
      assert.deepEqual([removed.canReply, removed.repliesEnabled, removed.canManageAgents], [false, false, false])
    } finally {
      await app.close()
    }
  })
})

databaseTest('a person replies to a visitor: sent, with one event for the widget, and a replay sends nothing', async () => {
  await withWebsiteChatFixture(async (fixture) => {
    const app = websiteChatApp(fixture, fixture.adminId)
    try {
      const endpointId = await createChat(app)
      const target = await visitorConversation(fixture, endpointId, fixture.adminId)
      const url = `/api/v1/comms/conversations/${target.conversation.id}/replies`
      const body = (overrides: Record<string, unknown> = {}) => ({
        expectedRevision: target.conversation.revision,
        expectedSendFenceRevision: target.conversation.sendFenceRevision,
        streamId: target.stream.id,
        inReplyToMessageId: target.inboundId,
        idempotencyKey: randomUUID(),
        body: 'Ano, v sobotu máme otevřeno od 9 do 12.',
        ...overrides,
      })

      const withFile = await app.inject(send('POST', url, body({ attachmentIds: [randomUUID()] })))
      assert.deepEqual([withFile.statusCode, withFile.json().error.code], [422, 'ATTACHMENTS_UNSUPPORTED'])
      const tooLong = await app.inject(send('POST', url, body({ body: 'x'.repeat(4001) })))
      assert.deepEqual([tooLong.statusCode, tooLong.json().error.code], [422, 'MESSAGE_TOO_LONG'])

      const input = body()
      const sent = await app.inject(send('POST', url, input))
      assert.equal(sent.statusCode, 200, sent.body)
      assert.equal(sent.json().data.deliveryState, 'sent')
      const message = await fixture.prisma.commsMessage.findUniqueOrThrow({
        where: { clientRequestId: input.idempotencyKey },
      })
      assert.deepEqual([message.kind, message.deliveryState, message.authorUserId, message.body],
        ['outbound', 'sent', fixture.adminId, input.body])
      const events = await fixture.prisma.commsWebsiteChatEvent.findMany({
        where: { conversationId: target.conversation.id },
      })
      assert.deepEqual(events.map((event) => [event.kind, event.messageId]), [['message', message.id]])
      const stream = await fixture.prisma.commsStream.findUniqueOrThrow({ where: { id: target.stream.id } })
      assert.equal(stream.sendClaimId, null, 'the claim is released once the reply settles')

      const replay = await app.inject(send('POST', url, input))
      assert.deepEqual(replay.json().data, sent.json().data, 'the same key reports what happened and sends nothing')
      assert.equal(await fixture.prisma.commsWebsiteChatEvent.count({
        where: { conversationId: target.conversation.id },
      }), 1)

      const stale = await app.inject(send('POST', url, body()))
      assert.equal(stale.statusCode, 409, 'a reply written against the old revision is refused')
      assert.equal(stale.json().error.code, 'CONVERSATION_CHANGED')
    } finally {
      await app.close()
    }
  })
})

databaseTest('nobody replies on a removed chat, or on a conversation they do not hold', async () => {
  await withWebsiteChatFixture(async (fixture) => {
    const app = websiteChatApp(fixture, fixture.adminId)
    try {
      const endpointId = await createChat(app)
      const unheld = await visitorConversation(fixture, endpointId, null)
      const reply = (target: Awaited<ReturnType<typeof visitorConversation>>) =>
        app.inject(send('POST', `/api/v1/comms/conversations/${target.conversation.id}/replies`, {
          expectedRevision: target.conversation.revision,
          expectedSendFenceRevision: target.conversation.sendFenceRevision,
          streamId: target.stream.id, inReplyToMessageId: target.inboundId,
          idempotencyKey: randomUUID(), body: 'Hello!',
        }))
      const notHeld = await reply(unheld)
      assert.deepEqual([notHeld.statusCode, notHeld.json().error.code], [409, 'REPLY_UNAVAILABLE'])
      const held = await visitorConversation(fixture, endpointId, fixture.adminId)
      await app.inject(send('DELETE', `/api/v1/comms/website-chat/${endpointId}`, { remove: true }))
      const afterRemoval = await reply(held)
      assert.deepEqual([afterRemoval.statusCode, afterRemoval.json().error.code], [409, 'REPLY_UNAVAILABLE'])
      assert.equal(await fixture.prisma.commsWebsiteChatEvent.count({
        where: { conversationId: { in: [unheld.conversation.id, held.conversation.id] } },
      }), 0)
    } finally {
      await app.close()
    }
  })
})
