import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { MetaReceiptEvent } from '@nessie/comms-meta'
import { claimCommsReply } from '../src/comms-reply-admission.js'
import { importCommsMetaEvents } from '../src/comms-meta-intake.js'
import { importCommsMetaReceipts } from '../src/comms-meta-receipts.js'
import { graphId, metaEvent, withMetaChannel, type MetaChannelFixture } from './comms-meta-support.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const at = (minutes: number) => new Date(Date.UTC(2026, 9, 11, 12, minutes))

/** A customer who wrote, and the stream and conversation intake made for them. */
const customerOn = async (fixture: MetaChannelFixture) => {
  const customerId = graphId()
  await importCommsMetaEvents(fixture.prisma, {
    endpointId: fixture.facebookEndpointId,
    mode: 'live',
    events: [metaEvent(fixture, {
      customerId, text: 'dobry den, mate jeste tu modrou mikinu? v L', occurredAt: at(0).toISOString(),
    })],
  })
  const stream = await fixture.prisma.commsStream.findUniqueOrThrow({
    where: { endpointId_externalStreamId: { endpointId: fixture.facebookEndpointId, externalStreamId: customerId } },
    include: { conversations: true },
  })
  return { customerId, streamId: stream.id, conversationId: stream.conversations[0]!.conversationId }
}

type Reply = { state: 'sent' | 'delivery_unknown' | 'failed' | 'dispatching'; minute: number; mid?: string }

const replies = async (
  fixture: MetaChannelFixture,
  target: { streamId: string; conversationId: string },
  rows: Reply[],
) => Promise.all(rows.map((row) => fixture.prisma.commsMessage.create({
  data: {
    conversationId: target.conversationId,
    streamId: target.streamId,
    kind: 'outbound',
    body: `Reply ${row.minute}`,
    authorUserId: fixture.memberId,
    occurredAt: at(row.minute),
    deliveryState: row.state,
    providerMessageId: row.mid ?? null,
    clientRequestId: randomUUID(),
  },
  select: { id: true },
})))

const receipt = (
  fixture: MetaChannelFixture,
  customerId: string,
  fields: Partial<MetaReceiptEvent> & Pick<MetaReceiptEvent, 'kind'>,
): MetaReceiptEvent => ({
  provider: 'facebook',
  accountId: fixture.pageId,
  customerId,
  watermark: null,
  messageIds: [],
  occurredAt: at(30).toISOString(),
  ...fields,
})

const stamps = async (fixture: MetaChannelFixture, ids: Array<{ id: string }>) => {
  const rows = await fixture.prisma.commsMessage.findMany({
    where: { id: { in: ids.map((row) => row.id) } },
    select: { id: true, deliveredAt: true, readAt: true, deliveryState: true },
  })
  return ids.map((row) => rows.find((stamped) => stamped.id === row.id)!)
}

databaseTest('a delivery watermark marks the sent replies at or before it, and nothing uncertain, refused or later',
  async () => {
    await withMetaChannel(async (fixture) => {
      const customer = await customerOn(fixture)
      const rows = await replies(fixture, customer, [
        { state: 'failed', minute: 1 },
        { state: 'sent', minute: 2, mid: 'm_a' },
        { state: 'delivery_unknown', minute: 3 },
        { state: 'dispatching', minute: 4 },
        { state: 'sent', minute: 10, mid: 'm_b' },
      ])
      const outcome = await importCommsMetaReceipts(fixture.prisma, {
        endpointId: fixture.facebookEndpointId,
        receipts: [receipt(fixture, customer.customerId, {
          kind: 'delivered', watermark: at(5).toISOString(), occurredAt: at(6).toISOString(),
        })],
      })
      assert.deepEqual(outcome, { receipted: 1 })
      const [failed, sentEarly, unknown, dispatching, sentLate] = await stamps(fixture, rows)
      assert.deepEqual(sentEarly!.deliveredAt, at(6))
      assert.equal(sentEarly!.readAt, null)
      for (const row of [failed, unknown, dispatching, sentLate]) {
        assert.equal(row!.deliveredAt, null, `${row!.deliveryState} is untouched`)
      }
    })
  })

databaseTest('a read naming one message covers every sent reply up to it, is a delivery too, and never moves back',
  async () => {
    await withMetaChannel(async (fixture) => {
      const customer = await customerOn(fixture)
      const rows = await replies(fixture, customer, [
        { state: 'sent', minute: 2, mid: 'm_a' },
        { state: 'sent', minute: 10, mid: 'm_b' },
        { state: 'sent', minute: 20, mid: 'm_c' },
      ])
      const delivered = receipt(fixture, customer.customerId, {
        kind: 'delivered', watermark: at(2).toISOString(), occurredAt: at(3).toISOString(),
      })
      const read = receipt(fixture, customer.customerId, {
        kind: 'read', messageIds: ['m_b'], occurredAt: at(15).toISOString(),
      })
      const first = await importCommsMetaReceipts(fixture.prisma, {
        endpointId: fixture.facebookEndpointId, receipts: [read, delivered],
      })
      // Oldest first: the delivery moves one reply, then the read moves two.
      assert.deepEqual(first, { receipted: 3 })
      const [a, b, c] = await stamps(fixture, rows)
      assert.deepEqual([a!.deliveredAt, a!.readAt], [at(3), at(15)], 'the earlier delivery instant stays')
      assert.deepEqual([b!.deliveredAt, b!.readAt], [at(15), at(15)], 'a read is a delivery too')
      assert.deepEqual([c!.deliveredAt, c!.readAt], [null, null], 'a reply after the one read is not read')
      // The same receipts again, and a later delivery covering what was read: nothing moves.
      const replay = await importCommsMetaReceipts(fixture.prisma, {
        endpointId: fixture.facebookEndpointId,
        receipts: [read, delivered, receipt(fixture, customer.customerId, {
          kind: 'delivered', watermark: at(10).toISOString(), occurredAt: at(16).toISOString(),
        })],
      })
      assert.deepEqual(replay, { receipted: 0 })
      assert.deepEqual(await stamps(fixture, rows), [a, b, c])
    })
  })

databaseTest('a receipt is never stamped before the reply it covers', async () => {
  await withMetaChannel(async (fixture) => {
    const customer = await customerOn(fixture)
    const [row] = await replies(fixture, customer, [{ state: 'sent', minute: 10, mid: 'm_a' }])
    // The device reports the read a minute before Nessie's own send instant.
    await importCommsMetaReceipts(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      receipts: [receipt(fixture, customer.customerId, {
        kind: 'read', messageIds: ['m_a'], occurredAt: at(9).toISOString(),
      })],
    })
    const [stamped] = await stamps(fixture, [row!])
    assert.deepEqual([stamped!.deliveredAt, stamped!.readAt], [at(10), at(10)])
  })
})

databaseTest('a receipt for a stranger or another account changes nothing and makes no stream', async () => {
  await withMetaChannel(async (fixture) => {
    const customer = await customerOn(fixture)
    const [row] = await replies(fixture, customer, [{ state: 'sent', minute: 2, mid: 'm_a' }])
    const stranger = graphId()
    const readAll = (customerId: string) =>
      receipt(fixture, customerId, { kind: 'read', watermark: at(30).toISOString() })
    const outcome = await importCommsMetaReceipts(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      receipts: [
        readAll(stranger),
        { ...readAll(customer.customerId), provider: 'instagram', accountId: fixture.instagramAccountId },
        { ...readAll(customer.customerId), accountId: graphId() },
      ],
    })
    assert.deepEqual(outcome, { receipted: 0 })
    assert.equal(await fixture.prisma.commsStream.count({ where: { externalStreamId: stranger } }), 0)
    assert.equal((await stamps(fixture, [row!]))[0]!.readAt, null)
  })
})

databaseTest('an echo settles an uncertain send before the receipt that covers it can', async () => {
  await withMetaChannel(async (fixture) => {
    const customer = await customerOn(fixture)
    const conversation = await fixture.prisma.commsConversation.findUniqueOrThrow({
      where: { id: customer.conversationId },
    })
    const inbound = await fixture.prisma.commsMessage.findFirstOrThrow({
      where: { streamId: customer.streamId, kind: 'inbound' },
    })
    const key = randomUUID()
    const text = 'Ano, L ještě máme 🙂'
    assert.equal(await claimCommsReply(fixture.prisma, {
      organizationId: fixture.organizationId,
      conversationId: customer.conversationId,
      streamId: customer.streamId,
      endpointId: fixture.facebookEndpointId,
      inReplyToMessageId: inbound.id,
      idempotencyKey: key,
      body: text,
      expectedRevision: conversation.revision,
      expectedSendFenceRevision: conversation.sendFenceRevision,
      author: { kind: 'person', userId: fixture.memberId },
    }), 'claimed')
    await fixture.prisma.commsMessage.update({
      where: { clientRequestId: key }, data: { deliveryState: 'delivery_unknown' },
    })
    const sent = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: key } })
    const later = new Date(sent.occurredAt.getTime() + 60_000).toISOString()
    const read = receipt(fixture, customer.customerId, { kind: 'read', watermark: later, occurredAt: later })
    assert.deepEqual(await importCommsMetaReceipts(fixture.prisma, {
      endpointId: fixture.facebookEndpointId, receipts: [read],
    }), { receipted: 0 }, 'an uncertain send is never settled by a receipt')
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      mode: 'live',
      events: [metaEvent(fixture, {
        customerId: customer.customerId, kind: 'echo', text, metadata: key, occurredAt: sent.occurredAt.toISOString(),
      })],
    })
    assert.deepEqual(await importCommsMetaReceipts(fixture.prisma, {
      endpointId: fixture.facebookEndpointId, receipts: [read],
    }), { receipted: 1 })
    const settled = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: key } })
    assert.equal(settled.deliveryState, 'sent')
    assert.deepEqual(settled.readAt, new Date(later))
  })
})
