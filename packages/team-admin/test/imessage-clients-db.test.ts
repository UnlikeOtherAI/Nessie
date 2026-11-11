import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { takeIMessageOutboxInTransaction } from '@nessie/executor-manage'
import type { ExecutorIMessageIncoming } from '@nessie/schemas'

import {
  ensureIMessageClientsChannelInTransaction,
  storeIMessagesInClientsInTransaction,
} from '../src/imessage-clients-channel.js'
import { settleIMessageOutboxInTransaction } from '../src/imessage-clients-reply.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

/**
 * iMessage's owner-only Clients channel (docs/standards/imessage.md): one
 * channel per Mac, both directions of a chat, deduplicated by Messages' GUID,
 * and a Clients reply handed to the Mac once and settled from its report, so
 * the Mac's own echo of the sent message adds nothing.
 */
const message = (guid: string, fromMe: boolean, text: string, at: string): ExecutorIMessageIncoming => ({
  guid, receivedAt: at, sender: fromMe ? '+447700900500' : '+447700900123', fromMe,
  ownAddress: '+447700900500', conversation: { id: '+447700900123', group: false, name: null },
  text, truncated: false, attachments: [],
})

databaseTest('a Mac\'s chat is mirrored once, and a Clients reply is handed over once and settled', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const owner = await prisma.user.create({ data: { email: `imessage-owner-${suffix}@example.test` } })
  const org = await prisma.organization.create({ data: { name: `iMessage ${suffix}` } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Work' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Everyone' } })
  try {
    const target = { executorId: randomUUID(), organizationId: org.id, teamId: team.id, ownerUserId: owner.id,
      address: '+447700900500', commsEndpointId: null }
    const endpointId = await prisma.$transaction((tx) => ensureIMessageClientsChannelInTransaction(tx, target))
    assert.equal(await prisma.$transaction((tx) => ensureIMessageClientsChannelInTransaction(tx, target)), endpointId,
      'one channel per Mac')
    const endpoint = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId },
      include: { grants: true } })
    assert.equal(endpoint.ownerUserId, owner.id)
    assert.equal(endpoint.label, '+447700900500', 'named after the chosen address')
    assert.deepEqual(endpoint.grants.map((grant) => [grant.userId, grant.role]), [[owner.id, 'manager']])

    const batch = [message('in-1', false, 'Hi', '2026-11-11T09:00:00Z'), message('me-1', true, 'On my way', '2026-11-11T09:01:00Z')]
    const stored = await prisma.$transaction((tx) => storeIMessagesInClientsInTransaction(tx, {
      endpointId, organizationId: org.id, ownerUserId: owner.id, messages: batch }))
    assert.deepEqual(stored.map((entry) => entry.created), [true, true])
    const again = await prisma.$transaction((tx) => storeIMessagesInClientsInTransaction(tx, {
      endpointId, organizationId: org.id, ownerUserId: owner.id, messages: batch }))
    assert.deepEqual(again.map((entry) => entry.created), [false, false], 'a replayed batch adds nothing')
    const conversationId = stored[0]!.conversationId
    const rows = await prisma.commsMessage.findMany({ where: { conversationId }, orderBy: { occurredAt: 'asc' } })
    assert.deepEqual(rows.map((row) => [row.kind, row.providerMessageId]), [['inbound', 'in-1'], ['outbound', 'me-1']])
    const conversation = await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId } })
    assert.equal(conversation.state, 'resolved', 'the owner\'s own reply on their iPhone answers the chat')
    assert.equal(conversation.assignedUserId, owner.id)
    assert.equal(await prisma.commsContact.count({ where: { organizationId: org.id } }), 0, 'no team contact is made')

    // A Clients reply waiting for the Mac is handed over once, then settled from the Mac's report.
    const streamId = rows[0]!.streamId!
    const reply = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'outbound', body: 'See you soon', occurredAt: new Date(),
      clientRequestId: randomUUID(), deliveryState: 'dispatching', dispatchedAt: new Date(), authorUserId: owner.id,
    } })
    const handed = await prisma.$transaction((tx) => takeIMessageOutboxInTransaction(tx, endpointId))
    assert.deepEqual(handed, [{ id: reply.id, to: '+447700900123', text: 'See you soon' }])
    assert.deepEqual(await prisma.$transaction((tx) => takeIMessageOutboxInTransaction(tx, endpointId)), [],
      'never handed over twice')
    const settled = await prisma.$transaction((tx) => settleIMessageOutboxInTransaction(tx, endpointId, [
      { id: reply.id, outcome: 'sent', messageGuid: 'me-2', from: '+447700900500' }]))
    assert.deepEqual(settled, [reply.id])
    const sent = await prisma.commsMessage.findUniqueOrThrow({ where: { id: reply.id } })
    assert.equal(sent.deliveryState, 'sent')
    assert.equal(sent.providerMessageId, 'me-2')
    assert.equal(sent.authorLabel, '+447700900500', 'the address chat.db says it left from')
    // The Mac's own copy of the sent message arrives later and adds nothing.
    const echo = await prisma.$transaction((tx) => storeIMessagesInClientsInTransaction(tx, {
      endpointId, organizationId: org.id, ownerUserId: owner.id,
      messages: [message('me-2', true, 'See you soon', new Date().toISOString())] }))
    assert.deepEqual(echo.map((entry) => entry.created), [false])
  } finally {
    await prisma.commsConversation.deleteMany({ where: { organizationId: org.id } })
    await prisma.commsEndpoint.deleteMany({ where: { organizationId: org.id } })
    await prisma.team.delete({ where: { id: team.id } })
    await prisma.project.delete({ where: { id: project.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: owner.id } })
    await prisma.$disconnect()
  }
})
