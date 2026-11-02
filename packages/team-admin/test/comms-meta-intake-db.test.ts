import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { claimCommsReply } from '../src/comms-reply-admission.js'
import { importCommsMetaEvents, type CommsAgentArrival } from '../src/comms-meta-intake.js'
import { graphId, metaEvent, withMetaChannel, type MetaChannelFixture } from './comms-meta-support.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const streamOf = async (fixture: MetaChannelFixture, customerId: string, endpointId = fixture.facebookEndpointId) =>
  fixture.prisma.commsStream.findUniqueOrThrow({
    where: { endpointId_externalStreamId: { endpointId, externalStreamId: customerId } },
    include: { conversations: { include: { conversation: true } } },
  })

const conversationOf = async (fixture: MetaChannelFixture, customerId: string) =>
  (await streamOf(fixture, customerId)).conversations[0]!.conversation

/** A person's reply claimed on a stream and admitted, as `sendCommsMetaReply` leaves it before Meta answers. */
const dispatchingReply = async (fixture: MetaChannelFixture, customerId: string, body: string) => {
  const stream = await streamOf(fixture, customerId)
  const conversation = stream.conversations[0]!.conversation
  const inbound = await fixture.prisma.commsMessage.findFirstOrThrow({
    where: { streamId: stream.id, kind: 'inbound' }, orderBy: { occurredAt: 'desc' },
  })
  const key = randomUUID()
  const claimed = await claimCommsReply(fixture.prisma, {
    organizationId: fixture.organizationId,
    conversationId: conversation.id,
    streamId: stream.id,
    endpointId: stream.endpointId,
    inReplyToMessageId: inbound.id,
    idempotencyKey: key,
    body,
    expectedRevision: conversation.revision,
    expectedSendFenceRevision: conversation.sendFenceRevision,
    author: { kind: 'person', userId: fixture.memberId },
  })
  assert.equal(claimed, 'claimed')
  await fixture.prisma.commsMessage.update({
    where: { clientRequestId: key }, data: { deliveryState: 'dispatching', dispatchedAt: new Date() },
  })
  return { key, streamId: stream.id, inboundId: inbound.id }
}

databaseTest('a delivery replayed twice stores one message', async () => {
  await withMetaChannel(async (fixture) => {
    const customerId = graphId()
    const events = [metaEvent(fixture, { customerId, text: 'helo, can u send me the pric list pls' })]
    const first = await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId, events, mode: 'live',
    })
    const second = await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId, events, mode: 'live',
    })
    assert.deepEqual([first.stored, second.stored], [1, 0])
    const stream = await streamOf(fixture, customerId)
    assert.equal(await fixture.prisma.commsMessage.count({ where: { streamId: stream.id } }), 1)
    const identity = await fixture.prisma.commsContactIdentity.findUniqueOrThrow({
      where: { id: stream.identityId! },
    })
    assert.deepEqual([identity.provider, identity.providerScope, identity.senderKey, identity.teamId],
      ['facebook', fixture.pageId, customerId, fixture.teamId])
    assert.equal(await fixture.prisma.commsContactIdentity.count({ where: { id: identity.id } }), 1)
  })
})

databaseTest('Facebook and Instagram use distinct account-scoped identities for the same sender id', async () => {
  await withMetaChannel(async (fixture) => {
    const customerId = graphId()
    await importCommsMetaEvents(fixture.prisma, { endpointId: fixture.facebookEndpointId,
      events: [metaEvent(fixture, { customerId })], mode: 'live',
      lookupCustomer: async () => ({ name: 'Marta Novak' }) })
    const instagram = { ...fixture, pageId: fixture.instagramAccountId }
    await importCommsMetaEvents(fixture.prisma, { endpointId: fixture.instagramEndpointId,
      events: [metaEvent(instagram, { provider: 'instagram', customerId })], mode: 'history' })
    const facebookStream = await streamOf(fixture, customerId)
    const instagramStream = await streamOf(fixture, customerId, fixture.instagramEndpointId)
    assert.notEqual(facebookStream.identityId, instagramStream.identityId)
    const identities = await fixture.prisma.commsContactIdentity.findMany({
      where: { id: { in: [facebookStream.identityId!, instagramStream.identityId!] } },
    })
    assert.deepEqual(identities.map((row) => [row.provider, row.providerScope]).sort(),
      [['facebook', fixture.pageId], ['instagram', fixture.instagramAccountId]].sort())
    assert.equal(identities.find((row) => row.provider === 'facebook')?.senderLabel, 'Marta Novak')
    assert.equal((await conversationOf(fixture, customerId)).state, 'needs_reply')
    assert.equal(instagramStream.conversations[0]?.conversation.state, 'resolved')
  })
})

databaseTest('two messages from one customer share one stream and one conversation', async () => {
  await withMetaChannel(async (fixture) => {
    const customerId = graphId()
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [metaEvent(fixture, { customerId, text: '¿Tienen envío a Canarias? 📦' })],
      mode: 'live',
    })
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [metaEvent(fixture, { customerId, text: 'y cuanto cuesta?' })],
      mode: 'live',
    })
    const streams = await fixture.prisma.commsStream.findMany({
      where: { endpointId: fixture.facebookEndpointId, externalStreamId: customerId },
      include: { conversations: true },
    })
    assert.equal(streams.length, 1)
    assert.equal(streams[0]!.conversations.length, 1)
    assert.equal(streams[0]!.customerAddress, customerId, 'a reply is addressed to the scoped id')
    const conversation = streams[0]!.conversations[0]!
    assert.equal(await fixture.prisma.commsMessage.count({
      where: { conversationId: conversation.conversationId },
    }), 2)
    const row = await fixture.prisma.commsConversation.findUniqueOrThrow({
      where: { id: conversation.conversationId },
    })
    assert.equal(row.topic, '¿Tienen envío a Canarias? 📦', 'the first message names the topic')
  })
})

databaseTest('a live message needs a reply, advances the fences and wakes inside its transaction', async () => {
  await withMetaChannel(async (fixture) => {
    const customerId = graphId()
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [metaEvent(fixture, { customerId, text: 'Moin! Ist mein Paket schon unterwegs?' })],
      mode: 'live',
    })
    const before = await conversationOf(fixture, customerId)
    const arrivals: CommsAgentArrival[] = []
    const message = metaEvent(fixture, { customerId, text: 'Hallo?? jemand da', attachments: ['image'] })
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [message],
      mode: 'live',
      onEligibleInbound: async (tx, arrival) => {
        // The callback sees the stored row: it runs in the storing transaction.
        const stored = await tx.commsMessage.findUnique({ where: { id: arrival.messageId } })
        assert.equal(stored?.providerMessageId, message.messageId)
        arrivals.push(arrival)
      },
    })
    const after = await conversationOf(fixture, customerId)
    assert.equal(after.state, 'needs_reply')
    assert.ok(after.revision > before.revision)
    assert.ok(after.sendFenceRevision > before.sendFenceRevision)
    assert.equal(arrivals.length, 1)
    assert.equal(arrivals[0]!.conversationId, after.id)
    assert.equal(arrivals[0]!.organizationId, fixture.organizationId)
    const stored = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { id: arrivals[0]!.messageId } })
    // The photo is a file Nessie fetches: pending, with one sync job queued in the same transaction.
    assert.deepEqual(stored.attachmentSummary, [{ kind: 'image', fetch: 'pending' }])
    const sync = await fixture.prisma.queueJob.findUniqueOrThrow({
      where: { idempotencyKey: `comms-attachments:${stored.id}:arrival` },
    })
    assert.equal(sync.topic, 'comms.attachments.sync')
    assert.deepEqual(sync.payload, { messageId: stored.id })
    await fixture.prisma.queueJob.delete({ where: { id: sync.id } })

    const refused = metaEvent(fixture, { customerId, text: 'ještě jedna otázka' })
    await assert.rejects(importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [refused],
      mode: 'live',
      onEligibleInbound: async () => { throw new Error('wake failed') },
    }), /wake failed/)
    assert.equal(await fixture.prisma.commsMessage.count({
      where: { providerMessageId: refused.messageId },
    }), 0, 'a wake that fails takes the message with it')
  })
})

databaseTest('an echo carrying a pending send key settles it as sent', async () => {
  await withMetaChannel(async (fixture) => {
    const customerId = graphId()
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [metaEvent(fixture, { customerId, text: 'Can I return a book I bought online?' })],
      mode: 'live',
    })
    const reply = await dispatchingReply(fixture, customerId, 'Yes, within 30 days.')
    const echo = metaEvent(fixture, {
      customerId, kind: 'echo', text: 'Yes, within 30 days.', metadata: reply.key,
    })
    const result = await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId, events: [echo], mode: 'live',
    })
    assert.deepEqual(result, { stored: 0, reconciled: 1 })
    const sent = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: reply.key } })
    assert.equal(sent.deliveryState, 'sent')
    assert.equal(sent.providerMessageId, echo.messageId)
    const stream = await fixture.prisma.commsStream.findUniqueOrThrow({ where: { id: reply.streamId } })
    assert.equal(stream.sendClaimId, null, 'the stream claim is released')
    const inbound = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { id: reply.inboundId } })
    assert.ok(inbound.repliedAt, 'the answered message is settled')
  })
})

databaseTest('an echo whose mid matches an uncertain send settles it as sent', async () => {
  await withMetaChannel(async (fixture) => {
    const customerId = graphId()
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [metaEvent(fixture, { customerId, text: 'r u open on sunday' })],
      mode: 'live',
    })
    const reply = await dispatchingReply(fixture, customerId, 'We open at 10 on Sundays.')
    const mid = `m_${randomUUID()}`
    await fixture.prisma.commsMessage.update({
      where: { clientRequestId: reply.key },
      data: { deliveryState: 'delivery_unknown', providerMessageId: mid },
    })
    const result = await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [metaEvent(fixture, { customerId, kind: 'echo', messageId: mid, text: 'We open at 10 on Sundays.' })],
      mode: 'live',
    })
    assert.equal(result.reconciled, 1)
    const sent = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: reply.key } })
    assert.equal(sent.deliveryState, 'sent')
  })
})

databaseTest('an Instagram echo without metadata settles the one send in flight with its text', async () => {
  await withMetaChannel(async (fixture) => {
    const customerId = graphId()
    const instagram = { ...fixture, pageId: fixture.instagramAccountId }
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.instagramEndpointId,
      events: [metaEvent(instagram, { customerId, provider: 'instagram', text: 'hii do u ship to Brno?' })],
      mode: 'live',
    })
    const stream = await streamOf(fixture, customerId, fixture.instagramEndpointId)
    const conversation = stream.conversations[0]!.conversation
    const inbound = await fixture.prisma.commsMessage.findFirstOrThrow({ where: { streamId: stream.id } })
    const key = randomUUID()
    assert.equal(await claimCommsReply(fixture.prisma, {
      organizationId: fixture.organizationId, conversationId: conversation.id, streamId: stream.id,
      endpointId: fixture.instagramEndpointId, inReplyToMessageId: inbound.id, idempotencyKey: key,
      body: 'Ano, do Brna posíláme.', expectedRevision: conversation.revision,
      expectedSendFenceRevision: conversation.sendFenceRevision,
      author: { kind: 'person', userId: fixture.memberId },
    }), 'claimed')
    await fixture.prisma.commsMessage.update({
      where: { clientRequestId: key }, data: { deliveryState: 'dispatching' },
    })
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.instagramEndpointId,
      events: [metaEvent(instagram, {
        customerId, provider: 'instagram', kind: 'echo', text: 'Ano, do Brna posíláme.',
      })],
      mode: 'live',
    })
    const sent = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: key } })
    assert.equal(sent.deliveryState, 'sent')
    assert.equal(await fixture.prisma.commsMessage.count({
      where: { streamId: stream.id, kind: 'outbound' },
    }), 1, 'no second copy of the same message')
  })
})

databaseTest('an echo matching nothing is a message sent outside Nessie and clears no obligation', async () => {
  await withMetaChannel(async (fixture) => {
    const customerId = graphId()
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [metaEvent(fixture, { customerId, text: 'Kolik stojí doprava? 🚚' })],
      mode: 'live',
    })
    const before = await conversationOf(fixture, customerId)
    const echo = metaEvent(fixture, { customerId, kind: 'echo', text: 'Answered from the phone app' })
    const result = await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId, events: [echo], mode: 'live',
    })
    assert.deepEqual(result, { stored: 1, reconciled: 0 })
    const outside = await fixture.prisma.commsMessage.findFirstOrThrow({
      where: { providerMessageId: echo.messageId },
    })
    assert.equal(outside.kind, 'outbound')
    assert.equal(outside.deliveryState, 'sent')
    assert.equal(outside.authorUserId, null)
    assert.equal(outside.authorAgentId, null)
    assert.equal(outside.authorLabel, 'Harbour Books')
    const after = await conversationOf(fixture, customerId)
    assert.ok(after.sendFenceRevision > before.sendFenceRevision, 'the fence advances')
    assert.equal(after.oldestNeedsReplyAt?.toISOString(), before.oldestNeedsReplyAt?.toISOString())
    assert.equal(after.state, 'needs_reply', 'the customer still waits for an answer')
  })
})

databaseTest('an unsent message loses its body and its obligation', async () => {
  await withMetaChannel(async (fixture) => {
    const customerId = graphId()
    const message = metaEvent(fixture, { customerId, text: 'oops wrong chat sry', attachments: ['audio'] })
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId, events: [message], mode: 'live',
    })
    assert.ok((await conversationOf(fixture, customerId)).oldestNeedsReplyAt)
    const unsentAt = new Date().toISOString()
    const result = await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [metaEvent(fixture, {
        customerId, kind: 'unsent', messageId: message.messageId, text: '', occurredAt: unsentAt,
      })],
      mode: 'live',
    })
    assert.deepEqual(result, { stored: 0, reconciled: 1 })
    const row = await fixture.prisma.commsMessage.findFirstOrThrow({
      where: { providerMessageId: message.messageId },
    })
    assert.equal(row.body, '')
    assert.equal(row.attachmentSummary, null)
    // Whatever the customer took back is freed by the same job.
    const freed = await fixture.prisma.queueJob.deleteMany({
      where: { idempotencyKey: { startsWith: `comms-attachments:${row.id}:` } },
    })
    assert.equal(freed.count, 2, 'one job fetched the voice message, one frees it')
    assert.equal(row.providerDeletedAt?.toISOString(), unsentAt)
    assert.ok(row.noReplyNeededAt)
    assert.equal((await conversationOf(fixture, customerId)).oldestNeedsReplyAt, null)
  })
})

databaseTest('history never reopens, never wakes and marks what it stores as imported', async () => {
  await withMetaChannel(async (fixture) => {
    const customerId = graphId()
    let woken = 0
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [
        metaEvent(fixture, { customerId, text: 'Bonjour, vous livrez en Belgique ?' }),
        metaEvent(fixture, { customerId, kind: 'echo', text: 'Oui, bien sûr.' }),
      ],
      mode: 'history',
      onEligibleInbound: async () => { woken += 1 },
    })
    const conversation = await conversationOf(fixture, customerId)
    assert.equal(conversation.state, 'resolved')
    assert.equal(conversation.oldestNeedsReplyAt, null)
    const rows = await fixture.prisma.commsMessage.findMany({ where: { conversationId: conversation.id } })
    assert.equal(rows.length, 2)
    assert.ok(rows.every((row) => row.importedAt !== null))

    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [metaEvent(fixture, { customerId, text: 'Merci! et le prix?' })],
      mode: 'history',
      onEligibleInbound: async () => { woken += 1 },
    })
    assert.equal((await conversationOf(fixture, customerId)).state, 'resolved')
    assert.equal(woken, 0)
  })
})

databaseTest('a new live message reopens a resolved conversation', async () => {
  await withMetaChannel(async (fixture) => {
    const customerId = graphId()
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [metaEvent(fixture, { customerId, text: 'Thanks, all good!' })],
      mode: 'live',
    })
    const conversation = await conversationOf(fixture, customerId)
    await fixture.prisma.commsConversation.update({
      where: { id: conversation.id }, data: { state: 'resolved', resolutionOutcome: 'answered' },
    })
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [metaEvent(fixture, { customerId, text: 'Actually one more thing...' })],
      mode: 'live',
    })
    const reopened = await conversationOf(fixture, customerId)
    assert.equal(reopened.state, 'needs_reply')
    assert.equal(reopened.resolutionOutcome, null)
  })
})

databaseTest('a new customer is named once, and a failed lookup stores the message anyway', async () => {
  await withMetaChannel(async (fixture) => {
    const named = graphId()
    const unnamed = graphId()
    let lookups = 0
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [
        metaEvent(fixture, { customerId: named, text: 'hello there' }),
        metaEvent(fixture, { customerId: unnamed, text: 'Dzień dobry' }),
      ],
      mode: 'live',
      lookupCustomer: async (customerId) => {
        lookups += 1
        if (customerId === unnamed) throw new Error('Graph unavailable')
        return { name: 'Dana Whitfield' }
      },
    })
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [
        metaEvent(fixture, { customerId: named, text: 'and another' }),
        metaEvent(fixture, { customerId: unnamed, text: 'Halo?' }),
      ],
      mode: 'live',
      lookupCustomer: async () => { lookups += 1; return { name: 'never asked' } },
    })
    assert.equal(lookups, 2, 'a known name and a lookup checked today are not asked again')
    assert.equal((await streamOf(fixture, named)).customerDisplayName, 'Dana Whitfield')
    const failed = await streamOf(fixture, unnamed)
    assert.equal(failed.customerDisplayName, null)
    assert.ok(failed.customerProfileCheckedAt)
    assert.equal(await fixture.prisma.commsMessage.count({ where: { streamId: failed.id } }), 2)
  })
})
