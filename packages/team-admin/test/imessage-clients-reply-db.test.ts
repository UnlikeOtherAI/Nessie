import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { takeIMessageOutboxInTransaction } from '@nessie/executor-manage'
import type { ExecutorIMessageIncoming } from '@nessie/schemas'

import { recoverCommsReply } from '../src/comms-reply-recovery.js'
import {
  ensureIMessageClientsChannelInTransaction,
  storeIMessagesInClientsInTransaction,
} from '../src/imessage-clients-channel.js'
import {
  IMessageReplyError,
  sendCommsIMessageReply,
  settleIMessageOutboxInTransaction,
  type IMessageReplyInput,
} from '../src/imessage-clients-reply.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

/**
 * What becomes of a Clients reply on iMessage (docs/standards/imessage.md →
 * "Clients replies"): the Mac's own copy never clashes with it, an unanswered
 * send is uncertain rather than failed, recovery never fails a reply the Mac
 * holds, nothing of it goes to CRM review, and the composer is refused at once
 * for a reply the Mac would refuse.
 */
const incoming = (guid: string, fromMe: boolean, text: string, at: string): ExecutorIMessageIncoming => ({
  guid, receivedAt: at, sender: fromMe ? '+447700900500' : '+447700900123', fromMe,
  ownAddress: '+447700900500', conversation: { id: '+447700900123', group: false, name: null },
  text, truncated: false, attachments: [],
})

const createWorld = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const owner = await prisma.user.create({ data: { email: `imessage-reply-${suffix}@example.test` } })
  const org = await prisma.organization.create({ data: { name: `iMessage replies ${suffix}` } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Work' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Everyone' } })
  const executor = await prisma.executor.create({ data: {
    organizationId: org.id, scopeKind: 'private', pairingOwnerUserId: owner.id, label: 'Studio Mac' } })
  const endpointId = await prisma.$transaction((tx) => ensureIMessageClientsChannelInTransaction(tx, {
    executorId: executor.id, organizationId: org.id, teamId: team.id, ownerUserId: owner.id,
    address: '+447700900500', commsEndpointId: null }))
  const stored = await prisma.$transaction((tx) => storeIMessagesInClientsInTransaction(tx, {
    endpointId, organizationId: org.id, ownerUserId: owner.id,
    messages: [incoming('in-1', false, 'Hi', '2026-11-11T09:00:00Z')] }))
  const conversationId = stored[0]!.conversationId
  const { streamId } = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId },
    select: { streamId: true } })
  /** A reply the owner pressed Send on, waiting for the Mac since `dispatchedAt`. */
  const reply = (body: string, dispatchedAt = new Date()) => prisma.commsMessage.create({ data: {
    conversationId, streamId, kind: 'outbound', body, occurredAt: dispatchedAt, clientRequestId: randomUUID(),
    deliveryState: 'dispatching', dispatchedAt, authorUserId: owner.id } })
  const cleanup = async () => {
    const messages = await prisma.commsMessage.findMany({ where: { conversationId }, select: { id: true } })
    for (const key of [conversationId, ...messages.map((message) => message.id)]) {
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: { contains: key } } })
    }
    await prisma.commsConversation.deleteMany({ where: { organizationId: org.id } })
    await prisma.executor.deleteMany({ where: { organizationId: org.id } })
    await prisma.commsEndpoint.deleteMany({ where: { organizationId: org.id } })
    await prisma.team.delete({ where: { id: team.id } })
    await prisma.project.delete({ where: { id: project.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: owner.id } })
  }
  return { owner, org, team, executor, endpointId, conversationId, streamId: streamId!, reply, cleanup }
}

databaseTest('the Mac\'s copy stored before its report is replaced by the reply, and no CRM review is queued',
  async () => {
    const prisma = new PrismaClient()
    const world = await createWorld(prisma)
    try {
      const sent = await world.reply('See you soon')
      await prisma.$transaction((tx) => takeIMessageOutboxInTransaction(tx, world.endpointId))
      // Clients mode reads the owner's own messages back: the copy can arrive before the Mac reports.
      await prisma.$transaction((tx) => storeIMessagesInClientsInTransaction(tx, {
        endpointId: world.endpointId, organizationId: world.org.id, ownerUserId: world.owner.id,
        messages: [incoming('me-9', true, 'See you soon', new Date().toISOString())] }))
      const settled = await prisma.$transaction((tx) => settleIMessageOutboxInTransaction(tx, world.endpointId, [
        { id: sent.id, outcome: 'sent', messageGuid: 'me-9', from: '+447700900500' }]))
      assert.deepEqual(settled, [sent.id])
      const copies = await prisma.commsMessage.findMany({ where: { streamId: world.streamId, providerMessageId: 'me-9' },
        select: { id: true, deliveryState: true } })
      assert.deepEqual(copies, [{ id: sent.id, deliveryState: 'sent' }], 'one message: the reply')
      assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: { contains: sent.id } } }), 0,
        'an owner-only channel\'s reply is never queued for CRM suggestion review')
    } finally {
      await world.cleanup()
      await prisma.$disconnect()
    }
  })

databaseTest('a send Messages never answered settles as uncertain, never failed', async () => {
  const prisma = new PrismaClient()
  const world = await createWorld(prisma)
  try {
    const sent = await world.reply('Running late')
    await prisma.$transaction((tx) => takeIMessageOutboxInTransaction(tx, world.endpointId))
    await prisma.$transaction((tx) => settleIMessageOutboxInTransaction(tx, world.endpointId, [
      { id: sent.id, outcome: 'unknown', message: 'Messages did not answer in time.' }]))
    const row = await prisma.commsMessage.findUniqueOrThrow({ where: { id: sent.id } })
    assert.equal(row.deliveryState, 'delivery_unknown')
  } finally {
    await world.cleanup()
    await prisma.$disconnect()
  }
})

databaseTest('recovery waits for a hand-over in progress and never fails a reply the Mac holds', async () => {
  const prisma = new PrismaClient()
  const world = await createWorld(prisma)
  try {
    const now = new Date()
    // Collectable now; past its collection time by the moment recovery looks.
    const waiting = await world.reply('Are you there?', new Date(now.getTime() - 100_000))
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    let handedOver: (() => void) | undefined
    const handed = new Promise<void>((resolve) => { handedOver = resolve })
    const heartbeat = prisma.$transaction(async (tx) => {
      const items = await takeIMessageOutboxInTransaction(tx, world.endpointId, now)
      handedOver?.()
      await gate
      return items
    }, { timeout: 20_000 })
    await handed
    const recovery = recoverCommsReply(prisma, waiting.clientRequestId!, new Date(now.getTime() + 30_000))
    await new Promise((resolve) => setTimeout(resolve, 500))
    release()
    assert.deepEqual((await heartbeat).map((item) => item.id), [waiting.id])
    assert.notEqual(await recovery, 'failed')
    const row = await prisma.commsMessage.findUniqueOrThrow({ where: { id: waiting.id } })
    assert.equal(row.deliveryState, 'dispatching', 'handed to the Mac, waiting for its report')
    assert.equal(row.providerDeliveryStatus, 'handed_to_mac')
  } finally {
    await world.cleanup()
    await prisma.$disconnect()
  }
})

databaseTest('the composer is refused at once for a reply the Mac would refuse', async () => {
  const prisma = new PrismaClient()
  const world = await createWorld(prisma)
  try {
    await prisma.executorIMessage.create({ data: { executorId: world.executor.id, organizationId: world.org.id,
      teamId: world.team.id, ownerUserId: world.owner.id, enabled: true, enabledAt: new Date(),
      address: '+447700900500', mode: 'assistant', commsEndpointId: world.endpointId } })
    const conversation = await prisma.commsConversation.findUniqueOrThrow({ where: { id: world.conversationId } })
    const send = (body: string) => sendCommsIMessageReply(prisma, {
      organizationId: world.org.id, conversationId: world.conversationId, streamId: world.streamId,
      inReplyToMessageId: null, idempotencyKey: randomUUID(), body,
      expectedRevision: conversation.revision, expectedSendFenceRevision: conversation.sendFenceRevision,
      author: { kind: 'person', userId: world.owner.id }, authorize: async () => true,
    } as IMessageReplyInput)
    const codeOf = async (body: string) => {
      try {
        await send(body)
        return 'sent'
      } catch (error) {
        return error instanceof IMessageReplyError ? error.code : String(error)
      }
    }
    // 2,001 emoji are 2,001 characters but 4,002 UTF-16 units: the Mac's limit, counted the Mac's way.
    assert.equal(await codeOf('😀'.repeat(2_001)), 'MESSAGE_TOO_LONG')
    // In "Only my Personal Assistant" mode the Mac never collects a Clients reply.
    assert.equal(await codeOf('Hello'), 'IMESSAGE_ASSISTANT_ONLY')
    assert.equal(await prisma.commsMessage.count({ where: { conversationId: world.conversationId,
      kind: 'outbound' } }), 0, 'nothing was claimed, so the draft stays as it was')
  } finally {
    await world.cleanup()
    await prisma.$disconnect()
  }
})
