import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { claimOutboxItemForSend, receiveAppleMessage } from '@nessie/team-admin'
import { prepareHumanOutboxFollowup } from '../src/services/comms/outbox-followup.js'
import { actor, withFixture } from './comms-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('replayed and reordered Apple events preserve the latest close and the exact customer', () =>
  withFixture(async ({ prisma, organizationId, teamId, memberId }) => {
    const businessId = randomUUID()
    const account = { organizationId, teamId, businessId, label: 'Demo', host: 'demo.api.infobip.com',
      apiKey: 'fixture', webhookPassword: 'fixture' }
    const endpoint = await prisma.commsEndpoint.create({ data: { organizationId, teamId, provider: 'apple_business',
      externalAccountId: businessId, status: 'active', audience: 'team', label: 'Demo', address: businessId } })
    const inbound = { sender: 'urn:mbid:CustomerABC=', to: businessId, integrationType: 'APPLE_BC' as const,
      messageId: randomUUID(), receivedAt: new Date(1000), message: { type: 'TEXT', text: 'Hello' } }
    await Promise.all([receiveAppleMessage(prisma, account, inbound), receiveAppleMessage(prisma, account, inbound)])
    const stream = await prisma.commsStream.findFirstOrThrow({ where: { endpointId: endpoint.id } })
    assert.equal(stream.customerAddress, inbound.sender)
    assert.equal(await prisma.commsMessage.count({ where: { streamId: stream.id } }), 1)
    const anchor = await prisma.commsMessage.findFirstOrThrow({ where: { streamId: stream.id },
      include: { conversation: true } })
    const input = { idempotencyKey: randomUUID(), streamId: stream.id, inReplyToMessageId: anchor.id,
      expectedRevision: anchor.conversation.revision, expectedSendFenceRevision: anchor.conversation.sendFenceRevision,
      message: { body: 'Thanks for contacting us.' } }
    const prepare = () => prepareHumanOutboxFollowup(prisma, actor(organizationId, memberId, teamId),
      anchor.conversationId, input)
    await assert.rejects(prepare)
    await prisma.commsEndpointGrant.create({ data: { endpointId: endpoint.id, userId: memberId,
      grantedByUserId: memberId, role: 'responder' } })
    const draft = await prepare()
    assert.deepEqual(await prepare(), draft)
    const item = await prisma.outboxItem.findUniqueOrThrow({ where: { id: draft.id } })
    assert.equal(item.recipientAddress, inbound.sender)
    assert.equal(item.followupAnchorMessageId, anchor.id)
    const close = { ...inbound, messageId: randomUUID(), receivedAt: new Date(3000), message: { type: 'CLOSE_CONVERSATION' } }
    await receiveAppleMessage(prisma, account, close)
    await assert.rejects(() => prisma.$transaction(tx => claimOutboxItemForSend(tx,
      { organizationId, teamId, userId: memberId }, item.id, { expectedRevision: item.revision, message: input.message })))
    assert.equal(await prisma.commsMessage.count({ where: { streamId: stream.id, kind: 'outbound' } }), 0)
    await receiveAppleMessage(prisma, account, { ...inbound, messageId: randomUUID(), receivedAt: new Date(2000) })
    const read = () => prisma.commsStream.findUniqueOrThrow({ where: { id: stream.id } })
    assert.deepEqual((await read()).appleClosedAt, close.receivedAt)
    await receiveAppleMessage(prisma, account, { ...inbound, messageId: randomUUID(), receivedAt: new Date(4000) })
    await receiveAppleMessage(prisma, account, close)
    assert.equal((await read()).appleClosedAt, null)
  }))
