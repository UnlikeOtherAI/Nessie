import assert from 'node:assert/strict'
import test from 'node:test'

import { MetaGraphError } from '@nessie/comms-meta'
import { importCommsMetaEvents } from '../src/comms-meta-intake.js'
import { markCommsMetaSeen } from '../src/comms-meta-seen.js'
import {
  fakeMetaClient,
  graphId,
  META_TEST_ENCRYPTION,
  metaEvent,
  withMetaChannel,
  type MetaChannelFixture,
} from './comms-meta-support.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

/** A live customer message on the Page, and the conversation it opened. */
const customerWrites = async (fixture: MetaChannelFixture, customerId: string, text: string, occurredAt: Date) => {
  const event = metaEvent(fixture, { customerId, text, occurredAt: occurredAt.toISOString() })
  await importCommsMetaEvents(fixture.prisma, { endpointId: fixture.facebookEndpointId, events: [event], mode: 'live' })
  const message = await fixture.prisma.commsMessage.findFirstOrThrow({ where: { providerMessageId: event.messageId } })
  return { messageId: message.id, conversationId: message.conversationId }
}

const seen = (
  fixture: MetaChannelFixture,
  meta: ReturnType<typeof fakeMetaClient>,
  target: { messageId: string; conversationId: string },
  now = new Date(),
  authorize = async () => true,
) => markCommsMetaSeen(fixture.prisma, { organizationId: fixture.organizationId, ...target, authorize }, {
  client: meta.client, encryptionSecret: META_TEST_ENCRYPTION, now,
})

databaseTest('the newest customer message is marked seen once per batch, on the Page, for that customer', async () => {
  await withMetaChannel(async (fixture) => {
    const meta = fakeMetaClient()
    const customerId = graphId()
    const first = await customerWrites(fixture, customerId, 'Bonjour, ma commande est arrivée cassée :(',
      new Date(Date.now() - 60_000))
    assert.deepEqual(await seen(fixture, meta, first), { marked: true })
    assert.deepEqual(meta.callsTo('senderAction').map((call) => call.input), [{
      pageId: fixture.pageId, pageToken: fixture.pageToken, customerId, action: 'mark_seen',
    }])
    // Another tab, a poll, a second replica: the batch is already told.
    assert.deepEqual(await seen(fixture, meta, first), { marked: false })
    const second = await customerWrites(fixture, customerId, 'vous etes la ?', new Date(Date.now() - 30_000))
    // The older message is no longer the newest: only what the reader shows last is told.
    assert.deepEqual(await seen(fixture, meta, first), { marked: false })
    assert.deepEqual(await seen(fixture, meta, second), { marked: true })
    assert.equal(meta.callsTo('senderAction').length, 2)
  })
})

databaseTest('nothing is told on a read-only channel, outside the 24-hour window or for another organisation',
  async () => {
    await withMetaChannel(async (fixture) => {
      const meta = fakeMetaClient()
      const message = await customerWrites(fixture, graphId(), 'Hallo, habt ihr morgen offen?',
        new Date(Date.now() - 60_000))
      assert.deepEqual(await seen(fixture, meta, message, new Date(Date.now() + 25 * 3_600_000)), { marked: false })
      // The person's reply authority, asked again with the channel's team, says no: nothing is claimed.
      const refusedTeams: string[] = []
      assert.deepEqual(await seen(fixture, meta, message, new Date(), async (teamId) => {
        refusedTeams.push(teamId)
        return false
      }), { marked: false })
      assert.deepEqual(refusedTeams, [fixture.teamId])
      const stream = await fixture.prisma.commsMessage.findUniqueOrThrow({
        where: { id: message.messageId }, select: { stream: { select: { seenMarkedThroughAt: true } } },
      })
      assert.equal(stream.stream?.seenMarkedThroughAt, null, 'a refusal claims no batch')
      assert.deepEqual(await markCommsMetaSeen(fixture.prisma, {
        organizationId: '00000000-0000-4000-8000-000000000000', ...message, authorize: async () => true,
      }, { client: meta.client, encryptionSecret: META_TEST_ENCRYPTION }), { marked: false })
      await fixture.prisma.commsEndpoint.update({
        where: { id: fixture.facebookEndpointId }, data: { status: 'read_only' },
      })
      assert.deepEqual(await seen(fixture, meta, message), { marked: false })
      assert.equal(meta.callsTo('senderAction').length, 0)
    })
  })

databaseTest('a withdrawn Page token marks the channel for reconnecting and tells nobody again for that batch',
  async () => {
    await withMetaChannel(async (fixture) => {
      const meta = fakeMetaClient({
        senderAction: async () => { throw new MetaGraphError({ code: 'NEEDS_REAUTHORIZATION', httpStatus: 400 }) },
      })
      const message = await customerWrites(fixture, graphId(), 'ciao!! ci siete', new Date(Date.now() - 60_000))
      assert.deepEqual(await seen(fixture, meta, message), { marked: false })
      const endpoint = await fixture.prisma.commsEndpoint.findUniqueOrThrow({
        where: { id: fixture.facebookEndpointId },
      })
      assert.equal(endpoint.syncHealthCode, 'provider_needs_reauthorization')
      assert.equal(meta.callsTo('senderAction').length, 1)
    })
  })
