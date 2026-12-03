import type { PrismaClient } from '@prisma/client'
import { applePeer, type AppleBusinessAccount, AppleInbound, AppleReports } from './apple-business-provider.js'
import { settleCommsReply } from './comms-reply-settlement.js'
import { z } from 'zod'

type Arrival = z.infer<typeof AppleInbound>['results'][number]
type Receipt = z.infer<typeof AppleReports>['results'][number]

const endpointWhere = (account: AppleBusinessAccount) => ({ provider: 'apple_business' as const,
  organizationId: account.organizationId, teamId: account.teamId, externalAccountId: account.businessId,
  status: 'active' as const })

export async function receiveAppleMessage(db: PrismaClient, account: AppleBusinessAccount, event: Arrival) {
  const peer = applePeer(account.businessId, event.sender, event.to)
  if (!peer || !['CLOSE_CONVERSATION', 'TEXT'].includes(event.message.type)) return
  const closed = event.message.type === 'CLOSE_CONVERSATION'
  const at = event.receivedAt
  const text = event.message.type === 'TEXT' ? event.message.text ?? '' : ''
  await db.$transaction(async tx => {
    const endpoint = await tx.commsEndpoint.findFirst({ where: endpointWhere(account), select: { id: true } })
    if (!endpoint) return
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
    const active = await tx.commsEndpoint.updateMany({ where: { ...endpointWhere(account), id: endpoint.id },
      data: { syncHealthCode: 'healthy', lastSyncedAt: new Date() } })
    if (!active.count) return
    await tx.commsEndpoint.updateMany({ where: { id: endpoint.id, senderActivatedAt: null },
      data: { senderActivatedAt: new Date() } })
    const key = { endpointId: endpoint.id, externalStreamId: peer }
    const stream = await tx.commsStream.upsert({ where: { endpointId_externalStreamId: key }, update: {},
      create: { ...key, customerAddress: peer, conversations: { create: { conversation: { create: {
        organizationId: account.organizationId, topic: text.trim().slice(0, 80) || 'Apple Messages for Business',
      } } } } }, include: { conversations: { select: { conversationId: true } } } })
    const conversationId = stream.conversations[0]?.conversationId
    if (!conversationId) throw new Error('APPLE_CONVERSATION_UNAVAILABLE')
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${stream.id}))`
    await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${conversationId}::uuid FOR UPDATE`
    const newer = !stream.appleEventAt || at > stream.appleEventAt || (closed && +at === +stream.appleEventAt)
    if (closed) {
      if (!newer || stream.appleClosedAt?.getTime() === at.getTime()) return
      await tx.commsStream.update({ where: { id: stream.id }, data: { appleClosedAt: at, appleEventAt: at } })
      await tx.commsConversation.update({ where: { id: conversationId }, data: { state: 'resolved',
        oldestNeedsReplyAt: null, revision: { increment: 1 }, sendFenceRevision: { increment: 1 } } })
      return
    }
    const inserted = await tx.commsMessage.createMany({ skipDuplicates: true, data: [{ streamId: stream.id,
      conversationId, kind: 'inbound', salesInboundKind: 'customer',
      providerMessageId: event.messageId, occurredAt: at, body: text,
      ...(!text ? { attachmentSummary: [{ kind: 'unsupported' }] } : {}) }] })
    if (!inserted.count || (!newer && stream.appleClosedAt)) return
    if (newer) await tx.commsStream.update({ where: { id: stream.id },
      data: { appleClosedAt: null, appleEventAt: at } })
    const conversation = await tx.commsConversation.findUniqueOrThrow({ where: { id: conversationId } })
    await tx.commsConversation.update({ where: { id: conversationId }, data: {
      state: 'needs_reply', resolutionOutcome: null, snoozedUntil: null,
      oldestNeedsReplyAt: conversation.oldestNeedsReplyAt && conversation.oldestNeedsReplyAt < at
        ? conversation.oldestNeedsReplyAt : at,
      latestMessageAt: conversation.latestMessageAt && conversation.latestMessageAt > at
        ? conversation.latestMessageAt : at,
      revision: { increment: 1 }, sendFenceRevision: { increment: 1 },
    } })
  })
}

export async function receiveAppleReceipt(db: PrismaClient, account: AppleBusinessAccount, receipt: Receipt) {
  const peer = applePeer(account.businessId, receipt.sender, receipt.to)
  const key = z.string().uuid().safeParse(receipt.messageId)
  if (!peer || !key.success) return
  const delivered = receipt.status.name === 'DELIVERED_TO_HANDSET'
  const failed = ['REJECTED', 'UNDELIVERABLE', 'EXPIRED'].includes(receipt.status.groupName)
  if (!delivered && !failed) return
  await db.$transaction(async tx => {
    const message = await tx.commsMessage.findFirst({ where: { clientRequestId: key.data, kind: 'outbound',
      providerMessageId: receipt.messageId, dispatchedAt: { not: null }, stream: { externalStreamId: peer,
        endpoint: endpointWhere(account) } }, select: { id: true, stream: { select: { endpointId: true } } } })
    if (!message?.stream) return
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${message.stream.endpointId}))`
    const current = await tx.commsMessage.findUniqueOrThrow({ where: { id: message.id } })
    if (current.deliveredAt || current.deliveryState === 'failed') return
    await settleCommsReply(tx, { clientRequestId: key.data, deliveryState: failed ? 'failed' : 'sent',
      ...(failed ? { deliveryErrorCode: 'PROVIDER_FAILED', confirmedDeliveryFailure: true } : {}) })
    if (delivered) await tx.commsMessage.update({ where: { id: message.id }, data: { deliveredAt: receipt.doneAt } })
    await tx.outboxItem.updateMany({ where: { sendKey: key.data, teamId: account.teamId,
      organizationId: account.organizationId, endpointId: message.stream.endpointId, channel: 'apple_business',
      recipientAddress: peer, status: { in: ['sending', 'sent'] } },
    data: { deliveryReport: delivered ? 'delivered' : 'failed' } })
  })
}
