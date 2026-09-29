import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { MetaGraphError, type MetaProvider } from '@nessie/comms-meta'

import { setClientsRespondingAgent } from '../src/comms-channel-agent.js'
import { claimCommsEndpointHealth } from '../src/comms-meta-health.js'
import { importCommsMetaEvents } from '../src/comms-meta-intake.js'
import { CommsMetaReplyError, sendCommsMetaReply, type CommsMetaReplyInput } from '../src/comms-meta-reply.js'
import {
  fakeMetaClient,
  graphId,
  META_TEST_ENCRYPTION,
  metaEvent,
  withMetaChannel,
  type MetaChannelFixture,
} from './comms-meta-support.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const HOUR = 60 * 60 * 1000

/** A customer's message `ageMs` ago, in a conversation the fixture's member has taken. */
const openConversation = async (
  fixture: MetaChannelFixture,
  options: { ageMs?: number; provider?: MetaProvider; text?: string } = {},
) => {
  const provider = options.provider ?? 'facebook'
  const endpointId = provider === 'facebook' ? fixture.facebookEndpointId : fixture.instagramEndpointId
  const accountId = provider === 'facebook' ? fixture.pageId : fixture.instagramAccountId
  const customerId = graphId()
  await importCommsMetaEvents(fixture.prisma, {
    endpointId,
    events: [metaEvent({ pageId: accountId }, {
      customerId, provider, text: options.text ?? 'Dobrý den, máte skladem Babičku? 📚',
      occurredAt: new Date(Date.now() - (options.ageMs ?? 60_000)).toISOString(),
    })],
    mode: 'live',
  })
  const stream = await fixture.prisma.commsStream.findUniqueOrThrow({
    where: { endpointId_externalStreamId: { endpointId, externalStreamId: customerId } },
    include: { conversations: true, messages: true },
  })
  const conversation = await fixture.prisma.commsConversation.update({
    where: { id: stream.conversations[0]!.conversationId },
    data: { assignedUserId: fixture.memberId, automationPausedAt: new Date() },
  })
  return { customerId, endpointId, streamId: stream.id, conversation, inboundId: stream.messages[0]!.id }
}

type Target = Awaited<ReturnType<typeof openConversation>>

const replyInput = (
  fixture: MetaChannelFixture,
  target: Target,
  overrides: Partial<CommsMetaReplyInput> = {},
): CommsMetaReplyInput => ({
  organizationId: fixture.organizationId,
  conversationId: target.conversation.id,
  streamId: target.streamId,
  idempotencyKey: randomUUID(),
  body: 'Ano, máme. Rezervujeme vám ji do pátku.',
  expectedRevision: target.conversation.revision,
  expectedSendFenceRevision: target.conversation.sendFenceRevision,
  inReplyToMessageId: target.inboundId,
  author: { kind: 'person', userId: fixture.memberId },
  authorize: async () => true,
  ...overrides,
})

const replyDeps = (client: ReturnType<typeof fakeMetaClient>['client'], humanAgentTag = false) => ({
  encryptionSecret: META_TEST_ENCRYPTION, client, humanAgentTag,
})

const refusal = (code: string) => (error: unknown) =>
  error instanceof CommsMetaReplyError && error.code === code

databaseTest('a person reply is sent with the Page token and settles the conversation', async () => {
  await withMetaChannel(async (fixture) => {
    const target = await openConversation(fixture)
    const meta = fakeMetaClient({ sendText: async () => ({ messageId: 'm_sent_1' }) })
    const input = replyInput(fixture, target)
    const result = await sendCommsMetaReply(fixture.prisma, input, replyDeps(meta.client))
    assert.equal(result.deliveryState, 'sent')
    assert.deepEqual(meta.callsTo('sendText').map((call) => call.input), [{
      provider: 'facebook', pageId: fixture.pageId, pageToken: fixture.pageToken,
      customerId: target.customerId, text: input.body, humanAgent: false, metadata: input.idempotencyKey,
    }])
    const row = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { id: result.messageId } })
    assert.equal(row.deliveryState, 'sent')
    assert.equal(row.providerMessageId, 'm_sent_1')
    assert.ok(row.dispatchedAt)
    assert.equal(row.authorUserId, fixture.memberId)
    const stream = await fixture.prisma.commsStream.findUniqueOrThrow({ where: { id: target.streamId } })
    assert.equal(stream.sendClaimId, null)
    const conversation = await fixture.prisma.commsConversation.findUniqueOrThrow({
      where: { id: target.conversation.id },
    })
    assert.equal(conversation.state, 'waiting_on_customer')
    assert.equal(conversation.oldestNeedsReplyAt, null)
  })
})

databaseTest('the window refuses an agent and an untagged person past 24 hours, before any call', async () => {
  await withMetaChannel(async (fixture) => {
    const agent = await fixture.prisma.agent.create({ data: { name: 'Juno', organizationId: fixture.organizationId } })
    const target = await openConversation(fixture, { ageMs: 24 * HOUR + 1000, text: 'pls answr asap!!' })
    const meta = fakeMetaClient()
    await assert.rejects(sendCommsMetaReply(fixture.prisma, replyInput(fixture, target, {
      author: { kind: 'agent', agentId: agent.id, approvedByUserId: null },
    }), replyDeps(meta.client, true)), refusal('REPLY_WINDOW_CLOSED'))
    await assert.rejects(sendCommsMetaReply(fixture.prisma, replyInput(fixture, target), replyDeps(meta.client)),
      refusal('REPLY_WINDOW_CLOSED'))
    assert.equal(meta.calls.length, 0)
    assert.equal(await fixture.prisma.commsMessage.count({
      where: { streamId: target.streamId, kind: 'outbound' },
    }), 0, 'nothing is claimed')
  })
})

databaseTest('a tagged person may reply after six days, and the send carries the Human Agent tag', async () => {
  await withMetaChannel(async (fixture) => {
    const target = await openConversation(fixture, { ageMs: 6 * 24 * HOUR, text: 'Hej! Någon där?' })
    const meta = fakeMetaClient()
    const result = await sendCommsMetaReply(fixture.prisma, replyInput(fixture, target), replyDeps(meta.client, true))
    assert.equal(result.deliveryState, 'sent')
    assert.equal((meta.callsTo('sendText')[0]!.input as { humanAgent: boolean }).humanAgent, true)
  })
})

databaseTest('an over-length reply is refused before any claim or call', async () => {
  await withMetaChannel(async (fixture) => {
    const facebook = await openConversation(fixture)
    const instagram = await openConversation(fixture, { provider: 'instagram' })
    const meta = fakeMetaClient()
    await assert.rejects(sendCommsMetaReply(fixture.prisma, replyInput(fixture, facebook, {
      body: 'a'.repeat(2001),
    }), replyDeps(meta.client)), refusal('MESSAGE_TOO_LONG'))
    // 334 characters, 1002 bytes: Instagram counts bytes.
    await assert.rejects(sendCommsMetaReply(fixture.prisma, replyInput(fixture, instagram, {
      body: '€'.repeat(334),
    }), replyDeps(meta.client)), (error: unknown) =>
      error instanceof CommsMetaReplyError && error.code === 'MESSAGE_TOO_LONG' && error.status === 422)
    assert.equal(meta.calls.length, 0)
    assert.equal(await fixture.prisma.commsMessage.count({
      where: { streamId: { in: [facebook.streamId, instagram.streamId] }, kind: 'outbound' },
    }), 0)
  })
})

databaseTest('an uncertain outcome keeps the stream claim and is never sent again', async () => {
  await withMetaChannel(async (fixture) => {
    const target = await openConversation(fixture)
    const meta = fakeMetaClient({
      sendText: async () => { throw new MetaGraphError({ code: 'DELIVERY_UNKNOWN', httpStatus: 502 }) },
    })
    const input = replyInput(fixture, target)
    await assert.rejects(sendCommsMetaReply(fixture.prisma, input, replyDeps(meta.client)),
      (error: unknown) => refusal('DELIVERY_UNKNOWN')(error) && (error as CommsMetaReplyError).status === 409)
    const row = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: input.idempotencyKey } })
    assert.equal(row.deliveryState, 'delivery_unknown')
    const stream = await fixture.prisma.commsStream.findUniqueOrThrow({ where: { id: target.streamId } })
    assert.equal(stream.sendClaimId, input.idempotencyKey, 'the claim stays until the echo settles it')

    const replay = await sendCommsMetaReply(fixture.prisma, input, replyDeps(meta.client))
    assert.deepEqual(replay, { messageId: row.id, deliveryState: 'delivery_unknown' })
    const conversation = await fixture.prisma.commsConversation.findUniqueOrThrow({
      where: { id: target.conversation.id },
    })
    await assert.rejects(sendCommsMetaReply(fixture.prisma, replyInput(fixture, target, {
      expectedRevision: conversation.revision,
      expectedSendFenceRevision: conversation.sendFenceRevision,
    }), replyDeps(meta.client)), refusal('CONVERSATION_CHANGED'))
    assert.equal(meta.callsTo('sendText').length, 1, 'Meta was asked exactly once')
  })
})

databaseTest('a definite refusal fails the reply, records why and releases the claim', async () => {
  await withMetaChannel(async (fixture) => {
    const target = await openConversation(fixture)
    const meta = fakeMetaClient({
      sendText: async () => { throw new MetaGraphError({ code: 'RECIPIENT_UNAVAILABLE', graphCode: 551 }) },
    })
    const input = replyInput(fixture, target)
    await assert.rejects(sendCommsMetaReply(fixture.prisma, input, replyDeps(meta.client)),
      (error: unknown) => refusal('RECIPIENT_UNAVAILABLE')(error) && (error as CommsMetaReplyError).status === 422)
    const row = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: input.idempotencyKey } })
    assert.equal(row.deliveryState, 'failed')
    assert.equal(row.deliveryErrorCode, 'RECIPIENT_UNAVAILABLE')
    const stream = await fixture.prisma.commsStream.findUniqueOrThrow({ where: { id: target.streamId } })
    assert.equal(stream.sendClaimId, null)
    const inbound = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { id: target.inboundId } })
    assert.equal(inbound.replyClaimId, null)
    assert.equal(inbound.repliedAt, null, 'the customer is still owed an answer')

    const windowRefused = fakeMetaClient({
      sendText: async () => { throw new MetaGraphError({ code: 'WINDOW_CLOSED', graphCode: 10 }) },
    })
    const current = await fixture.prisma.commsConversation.findUniqueOrThrow({ where: { id: target.conversation.id } })
    await assert.rejects(sendCommsMetaReply(fixture.prisma, replyInput(fixture, target, {
      expectedRevision: current.revision, expectedSendFenceRevision: current.sendFenceRevision,
    }), replyDeps(windowRefused.client)), refusal('PROVIDER_REJECTED'))
  })
})

databaseTest('a refused token marks the connection and moves both channels to reconnect', async () => {
  await withMetaChannel(async (fixture) => {
    const target = await openConversation(fixture)
    const meta = fakeMetaClient({
      sendText: async () => { throw new MetaGraphError({ code: 'NEEDS_REAUTHORIZATION', httpStatus: 401 }) },
    })
    const input = replyInput(fixture, target)
    await assert.rejects(sendCommsMetaReply(fixture.prisma, input, replyDeps(meta.client)),
      refusal('CHANNEL_NEEDS_RECONNECTING'))
    const row = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: input.idempotencyKey } })
    assert.deepEqual([row.deliveryState, row.deliveryErrorCode], ['failed', 'NEEDS_REAUTHORIZATION'])
    const connection = await fixture.prisma.commsMetaPageConnection.findUniqueOrThrow({
      where: { id: fixture.connectionId },
    })
    assert.equal(connection.status, 'needs_reauthorization')
    const endpoints = await fixture.prisma.commsEndpoint.findMany({
      where: { id: { in: [fixture.facebookEndpointId, fixture.instagramEndpointId] } },
    })
    for (const endpoint of endpoints) {
      assert.equal(endpoint.syncHealthCode, 'provider_needs_reauthorization')
      assert.equal(endpoint.healthRevision, 1)
      assert.ok(endpoint.lastSyncError && !endpoint.lastSyncError.includes('Meta text'))
      const alert = await fixture.prisma.queueJob.findFirst({
        where: { idempotencyKey: `clients-attention:endpoint:${endpoint.id}:1` },
      })
      assert.deepEqual(alert?.payload, {
        reason: 'channel_needs_reconnecting', endpointId: endpoint.id, healthRevision: 1,
      })
    }
  })
})

databaseTest('a health transition is claimed exactly once however many callers see it', async () => {
  await withMetaChannel(async (fixture) => {
    const claims = await Promise.all([
      claimCommsEndpointHealth(fixture.prisma, {
        endpointId: fixture.facebookEndpointId, next: 'provider_needs_reauthorization',
      }),
      claimCommsEndpointHealth(fixture.prisma, {
        endpointId: fixture.facebookEndpointId, next: 'provider_needs_reauthorization',
      }),
      claimCommsEndpointHealth(fixture.prisma, {
        endpointId: fixture.instagramEndpointId, next: 'provider_needs_reauthorization',
      }),
    ])
    assert.equal(claims.filter((revision) => revision !== null).length, 1, claims.join(','))
    assert.equal(await fixture.prisma.queueJob.count({
      where: { idempotencyKey: { startsWith: 'clients-attention:endpoint:' }, payload: {
        path: ['endpointId'], equals: fixture.facebookEndpointId,
      } },
    }), 1)
    assert.equal(await claimCommsEndpointHealth(fixture.prisma, {
      endpointId: fixture.facebookEndpointId, next: 'provider_needs_reauthorization',
    }), null, 'already there: nothing transitions')
  })
})

databaseTest('a reply the authority check refuses is failed without calling Meta', async () => {
  await withMetaChannel(async (fixture) => {
    const target = await openConversation(fixture)
    const meta = fakeMetaClient()
    const input = replyInput(fixture, target, { authorize: async () => false })
    await assert.rejects(sendCommsMetaReply(fixture.prisma, input, replyDeps(meta.client)),
      refusal('REPLY_UNAVAILABLE'))
    assert.equal(meta.calls.length, 0)
    const row = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: input.idempotencyKey } })
    assert.equal(row.deliveryState, 'failed')
    const stream = await fixture.prisma.commsStream.findUniqueOrThrow({ where: { id: target.streamId } })
    assert.equal(stream.sendClaimId, null)
  })
})

databaseTest('a takeover between the claim and the call refuses the send', async () => {
  await withMetaChannel(async (fixture) => {
    const target = await openConversation(fixture)
    const meta = fakeMetaClient()
    const input = replyInput(fixture, target, {
      authorize: async () => {
        await fixture.prisma.commsConversation.update({
          where: { id: target.conversation.id },
          data: { sendFenceRevision: { increment: 1 }, revision: { increment: 1 } },
        })
        return true
      },
    })
    await assert.rejects(sendCommsMetaReply(fixture.prisma, input, replyDeps(meta.client)),
      refusal('CONVERSATION_CHANGED'))
    assert.equal(meta.calls.filter((call) => call.name === 'sendText').length, 0)
    const row = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: input.idempotencyKey } })
    assert.equal(row.deliveryState, 'failed')
  })
})

databaseTest('an agent may not send into a conversation a person owns', async () => {
  await withMetaChannel(async (fixture) => {
    const agent = await fixture.prisma.agent.create({
      data: { name: 'Juno', organizationId: fixture.organizationId, ownerUserId: fixture.memberId, visibility: 'team' },
    })
    // Juno answers the channel automatically: its live `clients.customer_message` trigger.
    await setClientsRespondingAgent(fixture.prisma, {
      organizationId: fixture.organizationId, endpointId: fixture.facebookEndpointId, agentId: agent.id,
      mode: 'automatic', actor: { userId: fixture.memberId },
    })
    const target = await openConversation(fixture)
    const meta = fakeMetaClient()
    await assert.rejects(sendCommsMetaReply(fixture.prisma, replyInput(fixture, target, {
      author: { kind: 'agent', agentId: agent.id, approvedByUserId: null },
    }), replyDeps(meta.client)), refusal('REPLY_UNAVAILABLE'))
    assert.equal(meta.callsTo('sendText').length, 0)

    const free = await openConversation(fixture, { text: 'Is the café upstairs open?' })
    const conversation = await fixture.prisma.commsConversation.update({
      where: { id: free.conversation.id }, data: { assignedUserId: null, automationPausedAt: null },
    })
    const sent = await sendCommsMetaReply(fixture.prisma, replyInput(fixture, { ...free, conversation }, {
      author: { kind: 'agent', agentId: agent.id, approvedByUserId: null }, body: 'Yes, until 6 pm.',
    }), replyDeps(meta.client, true))
    assert.equal(sent.deliveryState, 'sent')
    assert.equal((meta.callsTo('sendText')[0]!.input as { humanAgent: boolean }).humanAgent, false)
    const row = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { id: sent.messageId } })
    assert.deepEqual([row.authorAgentId, row.authorUserId], [agent.id, null])
  })
})
