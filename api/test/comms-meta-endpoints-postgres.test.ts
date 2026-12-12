import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { importCommsMetaEvents } from '@nessie/team-admin'

import { registerCustomerCommsEndpointLifecycleRoutes } from '../src/routes/customer-comms-endpoint-lifecycle.js'
import { registerCustomerCommsEndpointRoutes } from '../src/routes/customer-comms-endpoints.js'
import { registerCustomerCommsReplyRoutes } from '../src/routes/customer-comms-replies.js'
import {
  fakeMetaRuntime,
  graphId,
  metaApp,
  metaRouteDeps,
  mutation,
  withMetaFixture,
  type MetaFixture,
} from './comms-meta-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const endpointApp = (fixture: MetaFixture, meta = fakeMetaRuntime()) => {
  const app = metaApp()
  const deps = metaRouteDeps(fixture, fixture.memberId)
  registerCustomerCommsEndpointRoutes(app, deps)
  registerCustomerCommsEndpointLifecycleRoutes(app, deps, meta)
  registerCustomerCommsReplyRoutes(app, deps, meta)
  return app
}

/** A customer's message on the Facebook channel, in a conversation the member has taken. */
const conversationFor = async (fixture: MetaFixture, text = 'Hola! tienen el libro en español?') => {
  const customerId = graphId()
  await importCommsMetaEvents(fixture.prisma, {
    endpointId: fixture.facebookEndpointId,
    events: [{
      provider: 'facebook', accountId: fixture.pageId, customerId, kind: 'message',
      messageId: `m_${randomUUID()}`, text, attachments: [],
      occurredAt: new Date(Date.now() - 60_000).toISOString(), metadata: null,
    }],
    mode: 'live',
  })
  const stream = await fixture.prisma.commsStream.findUniqueOrThrow({
    where: { endpointId_externalStreamId: { endpointId: fixture.facebookEndpointId, externalStreamId: customerId } },
    include: { conversations: true, messages: true },
  })
  const conversation = await fixture.prisma.commsConversation.update({
    where: { id: stream.conversations[0]!.conversationId },
    data: { assignedUserId: fixture.memberId, automationPausedAt: new Date() },
  })
  return { customerId, stream, conversation, inboundId: stream.messages[0]!.id }
}

databaseTest('replies toggle the channel, advance the fence and record who did it', async () => {
  await withMetaFixture(async (fixture) => {
    const { conversation } = await conversationFor(fixture)
    const app = endpointApp(fixture)
    try {
      const off = await app.inject(mutation('POST', `/api/comms/endpoints/${fixture.facebookEndpointId}/replies`, {
        enabled: false,
      }))
      assert.equal(off.statusCode, 200, off.body)
      assert.deepEqual(off.json().data, { repliesEnabled: false, status: 'read_only' })
      const fenced = await fixture.prisma.commsConversation.findUniqueOrThrow({ where: { id: conversation.id } })
      assert.equal(fenced.sendFenceRevision, conversation.sendFenceRevision + 1)
      const on = await app.inject(mutation('POST', `/api/comms/endpoints/${fixture.facebookEndpointId}/replies`, {
        enabled: true,
      }))
      assert.deepEqual(on.json().data, { repliesEnabled: true, status: 'active' })
      const activities = await fixture.prisma.commsActivity.findMany({
        where: { endpointId: fixture.facebookEndpointId }, orderBy: { createdAt: 'asc' },
      })
      assert.deepEqual(activities.map((row) => [row.kind, row.actorUserId]), [
        ['sender_paused', fixture.memberId], ['sender_activated', fixture.memberId],
      ])
      await fixture.prisma.commsMetaPageConnection.update({
        where: { id: fixture.connectionId }, data: { status: 'needs_reauthorization' },
      })
      await app.inject(mutation('POST', `/api/comms/endpoints/${fixture.facebookEndpointId}/replies`, { enabled: false }))
      const refused = await app.inject(mutation('POST', `/api/comms/endpoints/${fixture.facebookEndpointId}/replies`, {
        enabled: true,
      }))
      assert.equal(refused.json().error.code, 'CONNECTION_NOT_ACTIVE')
    } finally {
      await app.close()
    }
  })
})

databaseTest('disconnecting the last channel of a Page deletes its credential and keeps the conversations', async () => {
  await withMetaFixture(async (fixture) => {
    const { conversation } = await conversationFor(fixture)
    const meta = fakeMetaRuntime()
    const app = endpointApp(fixture, meta)
    try {
      const first = await app.inject(mutation('POST', `/api/comms/endpoints/${fixture.facebookEndpointId}/disconnect`, {
        confirm: true,
      }))
      assert.equal(first.statusCode, 200, first.body)
      const stillConnected = await fixture.prisma.commsMetaPageConnection.findUniqueOrThrow({
        where: { id: fixture.connectionId },
        select: { pageTokenCiphertext: true },
      })
      assert.ok(stillConnected.pageTokenCiphertext,
        'the Instagram channel still uses the Page token')
      assert.equal(meta.callsTo('unsubscribePage').length, 0)
      await app.inject(mutation('POST', `/api/comms/endpoints/${fixture.instagramEndpointId}/disconnect`, { confirm: true }))
      const connection = await fixture.prisma.commsMetaPageConnection.findUniqueOrThrow({ where: { id: fixture.connectionId } })
      assert.equal(connection.pageTokenCiphertext, null)
      assert.equal(connection.status, 'disconnected')
      assert.deepEqual(meta.callsTo('unsubscribePage').map((call) => call.input),
        [{ pageId: fixture.pageId, pageToken: fixture.pageToken }])
      const endpoint = await fixture.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: fixture.facebookEndpointId } })
      assert.equal(endpoint.status, 'disconnected')
      const kept = await fixture.prisma.commsConversation.findUniqueOrThrow({ where: { id: conversation.id } })
      assert.ok(kept.sendFenceRevision > conversation.sendFenceRevision)
      assert.equal(await fixture.prisma.commsMessage.count({ where: { conversationId: conversation.id } }), 1)
      assert.equal(await fixture.prisma.commsActivity.count({
        where: { endpointId: fixture.facebookEndpointId, kind: 'endpoint_disconnected', actorUserId: fixture.memberId },
      }), 1)
    } finally {
      await app.close()
    }
  })
})

databaseTest('a Meta channel refuses the email handover, and its sync queues recent conversations', async () => {
  await withMetaFixture(async (fixture) => {
    const app = endpointApp(fixture)
    try {
      const activate = await app.inject(mutation('POST', `/api/comms/endpoints/${fixture.facebookEndpointId}/activate`, {
        priorSenderStoppedAt: new Date(Date.now() - 60_000).toISOString(),
        handoverReference: 'Switched off Meta Business Suite auto-replies',
      }))
      assert.equal(activate.statusCode, 409)
      assert.equal(activate.json().error.code, 'PROVIDER_UNSUPPORTED')
      const sync = await app.inject(mutation('POST', `/api/comms/endpoints/${fixture.facebookEndpointId}/sync`, {
        history: true,
      }))
      assert.equal(sync.statusCode, 200, sync.body)
      assert.deepEqual(sync.json().data, { queued: true })
      const endpoint = await fixture.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: fixture.facebookEndpointId } })
      assert.equal(endpoint.syncHealthCode, 'catching_up')
      assert.equal(await fixture.prisma.queueJob.count({
        where: { topic: 'comms.meta.history', idempotencyKey: { startsWith: `comms-meta-history:${endpoint.id}:manual:` } },
      }), 1)
      const email = await app.inject(mutation('POST', `/api/comms/endpoints/${fixture.facebookEndpointId}/replies`, {
        enabled: 'yes',
      }))
      assert.equal(email.statusCode, 400)
    } finally {
      await app.close()
    }
  })
})

databaseTest('the reply route sends a Facebook reply, maps a refusal to its code and replays without sending', async () => {
  await withMetaFixture(async (fixture) => {
    const meta = fakeMetaRuntime({ sendText: async () => ({ messageId: 'm_route_sent' }) })
    const app = endpointApp(fixture, meta)
    try {
      const target = await conversationFor(fixture)
      const body = (overrides: Record<string, unknown> = {}) => ({
        expectedRevision: target.conversation.revision,
        expectedSendFenceRevision: target.conversation.sendFenceRevision,
        streamId: target.stream.id,
        inReplyToMessageId: target.inboundId,
        idempotencyKey: randomUUID(),
        body: 'Sí, lo tenemos. ¿Se lo reservamos?',
        ...overrides,
      })
      const tooLong = await app.inject(mutation('POST', `/api/comms/conversations/${target.conversation.id}/replies`,
        body({ body: 'x'.repeat(2001) })))
      assert.deepEqual([tooLong.statusCode, tooLong.json().error.code], [422, 'MESSAGE_TOO_LONG'])
      const input = body()
      const sent = await app.inject(mutation('POST', `/api/comms/conversations/${target.conversation.id}/replies`, input))
      assert.equal(sent.statusCode, 200, sent.body)
      assert.equal(sent.json().data.deliveryState, 'sent')
      assert.equal(meta.callsTo('sendText').length, 1)
      const replay = await app.inject(mutation('POST', `/api/comms/conversations/${target.conversation.id}/replies`, input))
      assert.deepEqual(replay.json().data, sent.json().data, 'Check delivery replays the same key without sending')
      assert.equal(meta.callsTo('sendText').length, 1)
    } finally {
      await app.close()
    }
  })
})

databaseTest('the seen route tells Meta once per batch, and only for the person who may reply', async () => {
  await withMetaFixture(async (fixture) => {
    const meta = fakeMetaRuntime()
    const app = endpointApp(fixture, meta)
    const outsiderApp = metaApp()
    registerCustomerCommsReplyRoutes(outsiderApp, metaRouteDeps(fixture, fixture.outsiderId), meta)
    const unconfigured = metaApp()
    registerCustomerCommsReplyRoutes(unconfigured, metaRouteDeps(fixture, fixture.memberId), null)
    try {
      const target = await conversationFor(fixture, 'bonjour, vous livrez en Belgique ?')
      const seen = (on: typeof app, messageId: string) =>
        on.inject(mutation('POST', `/api/comms/conversations/${target.conversation.id}/seen`, { messageId }))
      const nobody = await seen(unconfigured, target.inboundId)
      assert.deepEqual([nobody.statusCode, nobody.json().data], [200, { marked: false }], 'no Meta app, nobody to tell')
      const outsider = await seen(outsiderApp, target.inboundId)
      assert.notDeepEqual(outsider.json().data, { marked: true }, 'someone who may not reply tells nobody')
      assert.equal(meta.callsTo('senderAction').length, 0)
      const told = await seen(app, target.inboundId)
      assert.deepEqual([told.statusCode, told.json().data], [200, { marked: true }], told.body)
      assert.deepEqual(meta.callsTo('senderAction').map((call) => call.input), [{
        pageId: fixture.pageId, pageToken: fixture.pageToken, customerId: target.customerId, action: 'mark_seen',
      }])
      assert.deepEqual((await seen(app, target.inboundId)).json().data, { marked: false }, 'once per batch')
      const unknown = await app.inject(mutation('POST', `/api/comms/conversations/${target.conversation.id}/seen`, {
        messageId: target.inboundId, extra: true,
      }))
      assert.equal(unknown.statusCode, 400, 'the body is exactly the message id')
      assert.equal(meta.callsTo('senderAction').length, 1)
    } finally {
      await Promise.all([app.close(), outsiderApp.close(), unconfigured.close()])
    }
  })
})
