import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { MetaGraphError } from '@nessie/comms-meta'
import { importCommsMetaEvents } from '@nessie/team-admin'

import { registerCustomerCommsReplyRoutes } from '../src/routes/customer-comms-replies.js'
import type { CommsMetaRuntime } from '../src/routes/comms/meta-runtime.js'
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

const typingApp = (fixture: MetaFixture, userId: string, meta: CommsMetaRuntime | null) => {
  const app = metaApp()
  registerCustomerCommsReplyRoutes(app, metaRouteDeps(fixture, userId), meta)
  return app
}

/** A customer's message on the Facebook channel, in a conversation the member holds. */
const heldConversation = async (fixture: MetaFixture) => {
  const customerId = graphId()
  await importCommsMetaEvents(fixture.prisma, {
    endpointId: fixture.facebookEndpointId,
    events: [{
      provider: 'facebook', accountId: fixture.pageId, customerId, kind: 'message',
      messageId: `m_${randomUUID()}`, text: 'tienen envío a Brno??', attachments: [],
      occurredAt: new Date(Date.now() - 60_000).toISOString(), metadata: null,
    }],
    mode: 'live',
  })
  const stream = await fixture.prisma.commsStream.findUniqueOrThrow({
    where: { endpointId_externalStreamId: { endpointId: fixture.facebookEndpointId, externalStreamId: customerId } },
    include: { conversations: true },
  })
  const conversationId = stream.conversations[0]!.conversationId
  await fixture.prisma.commsConversation.update({
    where: { id: conversationId }, data: { assignedUserId: fixture.memberId, automationPausedAt: new Date() },
  })
  const typing = (typingOn: boolean) =>
    mutation('POST', `/api/v1/comms/conversations/${conversationId}/typing`, { streamId: stream.id, typing: typingOn })
  return { customerId, streamId: stream.id, conversationId, typing }
}

databaseTest('the person holding a Meta conversation shows and hides the typing bubble', async () => {
  await withMetaFixture(async (fixture) => {
    const held = await heldConversation(fixture)
    const meta = fakeMetaRuntime()
    const app = typingApp(fixture, fixture.memberId, meta)
    try {
      const on = await app.inject(held.typing(true))
      assert.equal(on.statusCode, 200, on.body)
      assert.deepEqual(on.json().data, { sent: true })
      const off = await app.inject(held.typing(false))
      assert.equal(off.statusCode, 200, off.body)
      assert.deepEqual(meta.callsTo('senderAction').map((call) => call.input), [
        { pageId: fixture.pageId, pageToken: fixture.pageToken, customerId: held.customerId, action: 'typing_on' },
        { pageId: fixture.pageId, pageToken: fixture.pageToken, customerId: held.customerId, action: 'typing_off' },
      ])
    } finally {
      await app.close()
    }
  })
})

databaseTest('typing is refused wherever the same person could not reply', async () => {
  await withMetaFixture(async (fixture) => {
    const held = await heldConversation(fixture)
    // The 7-day Human Agent window is for messages: a signal keeps to 24 hours.
    const meta = fakeMetaRuntime({}, { humanAgentTag: true })
    const refused = async (userId: string, status: number, code: string, runtime: CommsMetaRuntime | null = meta) => {
      const app = typingApp(fixture, userId, runtime)
      try {
        const response = await app.inject(held.typing(true))
        assert.equal(response.statusCode, status, response.body)
        assert.equal(response.json().error.code, code)
      } finally {
        await app.close()
      }
    }

    await refused(fixture.memberId, 409, 'REPLY_UNAVAILABLE', null)
    // A teammate with no grant on the channel reads it but cannot answer it.
    await refused(fixture.outsiderId, 409, 'REPLY_UNAVAILABLE')
    await fixture.prisma.commsConversation.update({
      where: { id: held.conversationId }, data: { assignedUserId: null },
    })
    await refused(fixture.memberId, 409, 'REPLY_UNAVAILABLE')
    await fixture.prisma.commsConversation.update({
      where: { id: held.conversationId }, data: { assignedUserId: fixture.memberId },
    })
    await fixture.prisma.commsEndpoint.update({ where: { id: fixture.facebookEndpointId }, data: { status: 'read_only' } })
    await refused(fixture.memberId, 409, 'REPLY_UNAVAILABLE')
    await fixture.prisma.commsEndpoint.update({ where: { id: fixture.facebookEndpointId }, data: { status: 'active' } })
    await fixture.prisma.commsMessage.updateMany({
      where: { streamId: held.streamId }, data: { occurredAt: new Date(Date.now() - 2 * 86_400_000) },
    })
    await refused(fixture.memberId, 409, 'REPLY_WINDOW_CLOSED')
    assert.equal(meta.callsTo('senderAction').length, 0)
  })
})

databaseTest('a refused token marks the channel for reconnecting', async () => {
  await withMetaFixture(async (fixture) => {
    const held = await heldConversation(fixture)
    const meta = fakeMetaRuntime({
      senderAction: async () => { throw new MetaGraphError({ code: 'NEEDS_REAUTHORIZATION', httpStatus: 401 }) },
    })
    const app = typingApp(fixture, fixture.memberId, meta)
    try {
      const response = await app.inject(held.typing(true))
      assert.equal(response.statusCode, 422, response.body)
      assert.equal(response.json().error.code, 'CHANNEL_NEEDS_RECONNECTING')
      const endpoint = await fixture.prisma.commsEndpoint.findUniqueOrThrow({
        where: { id: fixture.facebookEndpointId },
      })
      assert.equal(endpoint.syncHealthCode, 'provider_needs_reauthorization')
    } finally {
      await app.close()
    }
  })
})
