import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { claimCommsReply, type CommsReplyClaimInput } from '../src/comms-reply-admission.js'
import { importCommsMetaEvents } from '../src/comms-meta-intake.js'
import { settleCommsReply } from '../src/comms-reply-settlement.js'
import { recoverCommsReply } from '../src/comms-reply-recovery.js'
import { graphId, metaEvent, withMetaChannel, type MetaChannelFixture } from './comms-meta-support.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const conversationWithMessage = async (fixture: MetaChannelFixture) => {
  const customerId = graphId()
  await importCommsMetaEvents(fixture.prisma, {
    endpointId: fixture.facebookEndpointId,
    events: [metaEvent(fixture, { customerId, text: 'Buongiorno, avete il libro in italiano?' })],
    mode: 'live',
  })
  const stream = await fixture.prisma.commsStream.findUniqueOrThrow({
    where: { endpointId_externalStreamId: { endpointId: fixture.facebookEndpointId, externalStreamId: customerId } },
    include: { conversations: { include: { conversation: true } }, messages: true },
  })
  return { stream, conversation: stream.conversations[0]!.conversation, inbound: stream.messages[0]! }
}

const claimInput = (
  fixture: MetaChannelFixture,
  target: Awaited<ReturnType<typeof conversationWithMessage>>,
  overrides: Partial<CommsReplyClaimInput>,
): CommsReplyClaimInput => ({
  organizationId: fixture.organizationId,
  conversationId: target.conversation.id,
  streamId: target.stream.id,
  endpointId: fixture.facebookEndpointId,
  inReplyToMessageId: target.inbound.id,
  idempotencyKey: randomUUID(),
  body: 'Sì, certo.',
  expectedRevision: target.conversation.revision,
  expectedSendFenceRevision: target.conversation.sendFenceRevision,
  author: { kind: 'person', userId: fixture.memberId },
  ...overrides,
})

databaseTest('an agent at its reply limit is refused, counting only agent replies, and nothing is written', async () => {
  await withMetaChannel(async (fixture) => {
    const agent = await fixture.prisma.agent.create({ data: { name: 'Juno', organizationId: fixture.organizationId } })
    const target = await conversationWithMessage(fixture)
    const outbound = (author: { authorAgentId: string } | { authorUserId: string }) => ({
      conversationId: target.conversation.id, streamId: target.stream.id, kind: 'outbound' as const,
      body: 'earlier reply', occurredAt: new Date(), deliveryState: 'sent' as const, ...author,
    })
    // Five replies from a person do not count against an agent's limit.
    await fixture.prisma.commsMessage.createMany({
      data: Array.from({ length: 5 }, () => outbound({ authorUserId: fixture.memberId })),
    })
    const limits = { perHour: 2, perDay: 30 }
    const agentAuthor = { kind: 'agent' as const, agentId: agent.id }
    const first = claimInput(fixture, target, { author: agentAuthor, limits })
    assert.equal(await claimCommsReply(fixture.prisma, first), 'claimed')
    await fixture.prisma.commsStream.update({
      where: { id: target.stream.id }, data: { sendClaimId: null, sendClaimFenceRevision: null },
    })
    await fixture.prisma.commsMessage.create({ data: outbound({ authorAgentId: agent.id }) })
    const current = await fixture.prisma.commsConversation.findUniqueOrThrow({ where: { id: target.conversation.id } })
    const atLimit = claimInput(fixture, { ...target, conversation: current }, { author: agentAuthor, limits })
    assert.equal(await claimCommsReply(fixture.prisma, atLimit), 'limit')
    assert.equal(await fixture.prisma.commsMessage.count({
      where: { clientRequestId: atLimit.idempotencyKey },
    }), 0)
    const stream = await fixture.prisma.commsStream.findUniqueOrThrow({ where: { id: target.stream.id } })
    assert.equal(stream.sendClaimId, null, 'no claim is taken at the limit')
    const unchanged = await fixture.prisma.commsConversation.findUniqueOrThrow({
      where: { id: target.conversation.id },
    })
    assert.equal(unchanged.revision, current.revision)
    // A person is never limited.
    assert.equal(await claimCommsReply(fixture.prisma, claimInput(fixture, { ...target, conversation: current }, {
      limits,
    })), 'claimed')
  })
})

databaseTest('a claim is lost when the conversation moved or the stream is already sending', async () => {
  await withMetaChannel(async (fixture) => {
    const target = await conversationWithMessage(fixture)
    assert.equal(await claimCommsReply(fixture.prisma, claimInput(fixture, target, {
      expectedSendFenceRevision: target.conversation.sendFenceRevision + 1,
    })), 'changed')
    const first = claimInput(fixture, target, {})
    assert.equal(await claimCommsReply(fixture.prisma, first), 'claimed')
    const inbound = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { id: target.inbound.id } })
    assert.equal(inbound.replyClaimId, first.idempotencyKey, 'the unanswered message is claimed')
    const current = await fixture.prisma.commsConversation.findUniqueOrThrow({ where: { id: target.conversation.id } })
    assert.equal(await claimCommsReply(fixture.prisma, claimInput(fixture, { ...target, conversation: current }, {})),
      'changed')
  })
})

databaseTest('recovery fails a stale pending Meta reply and makes a stale dispatching one uncertain', async () => {
  await withMetaChannel(async (fixture) => {
    const stale = new Date(Date.now() - 3 * 60 * 1000)
    const pendingTarget = await conversationWithMessage(fixture)
    const pending = claimInput(fixture, pendingTarget, {})
    assert.equal(await claimCommsReply(fixture.prisma, pending), 'claimed')
    await fixture.prisma.commsMessage.update({
      where: { clientRequestId: pending.idempotencyKey }, data: { createdAt: stale },
    })
    assert.equal(await recoverCommsReply(fixture.prisma, pending.idempotencyKey), 'failed')
    const pendingStream = await fixture.prisma.commsStream.findUniqueOrThrow({ where: { id: pendingTarget.stream.id } })
    assert.equal(pendingStream.sendClaimId, null, 'a reply that never reached Meta releases its claim')

    const dispatchingTarget = await conversationWithMessage(fixture)
    const dispatching = claimInput(fixture, dispatchingTarget, {})
    assert.equal(await claimCommsReply(fixture.prisma, dispatching), 'claimed')
    await fixture.prisma.commsMessage.update({
      where: { clientRequestId: dispatching.idempotencyKey },
      data: { deliveryState: 'dispatching', dispatchedAt: new Date(), createdAt: stale },
    })
    assert.equal(await recoverCommsReply(fixture.prisma, dispatching.idempotencyKey), 'dispatching',
      'a call admitted just now is still in flight')
    await fixture.prisma.commsMessage.update({
      where: { clientRequestId: dispatching.idempotencyKey }, data: { dispatchedAt: stale },
    })
    assert.equal(await recoverCommsReply(fixture.prisma, dispatching.idempotencyKey), 'delivery_unknown')
    const row = await fixture.prisma.commsMessage.findUniqueOrThrow({
      where: { clientRequestId: dispatching.idempotencyKey },
    })
    assert.equal(row.deliveryState, 'delivery_unknown')
    const stream = await fixture.prisma.commsStream.findUniqueOrThrow({ where: { id: dispatchingTarget.stream.id } })
    assert.equal(stream.sendClaimId, dispatching.idempotencyKey, 'an uncertain send keeps its claim')
    assert.equal(await recoverCommsReply(fixture.prisma, dispatching.idempotencyKey), 'delivery_unknown')
  })
})


databaseTest('takeover retains an uncertain claim across every stream until the ledger confirms settlement', async () => {
  await withMetaChannel(async (fixture) => {
    const { prisma } = fixture
    const target = await conversationWithMessage(fixture)
    const linked = await conversationWithMessage(fixture)
    await prisma.commsConversationStream.create({ data: {
      streamId: linked.stream.id, conversationId: target.conversation.id,
    } })
    const agent = await prisma.agent.create({ data: { name: 'Reply owner', organizationId: fixture.organizationId } })
    const first = claimInput(fixture, target, { conversationWide: true, author: { kind: 'agent', agentId: agent.id } })
    assert.equal(await claimCommsReply(prisma, first), 'claimed')
    const owned = await prisma.commsConversation.findUniqueOrThrow({ where: { id: target.conversation.id } })
    assert.equal(owned.replyOwnerAgentId, agent.id)
    await prisma.$transaction(tx => settleCommsReply(tx, { clientRequestId: first.idempotencyKey,
      deliveryState: 'delivery_unknown' }))
    const taken = await prisma.commsConversation.update({ where: { id: owned.id }, data: {
      assignedUserId: fixture.memberId, replyOwnerAgentId: null, revision: { increment: 1 },
      sendFenceRevision: { increment: 1 },
    } })
    const competing = claimInput(fixture, { ...target, conversation: taken, stream: linked.stream },
      { conversationWide: true, inReplyToMessageId: null })
    assert.equal(await claimCommsReply(prisma, competing), 'changed')
    await prisma.$transaction(tx => settleCommsReply(tx, { clientRequestId: first.idempotencyKey,
      deliveryState: 'sent' }))
    const settled = await prisma.commsConversation.findUniqueOrThrow({ where: { id: owned.id } })
    assert.equal(await claimCommsReply(prisma, { ...competing, expectedRevision: settled.revision,
      expectedSendFenceRevision: settled.sendFenceRevision }), 'claimed')
  })
})
