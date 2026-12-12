import type { Prisma, PrismaClient } from '@prisma/client'
import { parseWhatsAppConnection } from '@nessie/db'
import type { CommsAgentArrival } from './comms-meta-intake.js'
import type { WhatsAppInboundEvent } from '@nessie/comms-meta'
import { pendingCommsAttachments } from '@nessie/schemas'
import { z } from 'zod'
import { resolveContactIdentity } from './comms-contact-identity.js'
import { queueCommsAttachmentSync } from './comms-attachment-queue.js'
import { settleCommsReply } from './comms-reply-settlement.js'
import { CommsSourceAuthorityError, prepareCommsSourceAuthority, type CommsSourceAuthorityDeps } from './comms-source-authority.js'

type Inbound = Extract<WhatsAppInboundEvent, { kind: 'message' }>
type Status = Extract<WhatsAppInboundEvent, { kind: 'status' }>
type Endpoint = { id: string; organizationId: string; teamId: string; externalAccountId: string;
  personalOwnerUserId: string | null }

const storeInbound = async (tx: Prisma.TransactionClient, endpoint: Endpoint, event: Inbound) => {
  const at = new Date(event.occurredAt)
  const key = { endpointId: endpoint.id, externalStreamId: event.customerId }
  const identity = endpoint.personalOwnerUserId ? null : await resolveContactIdentity(tx, endpoint,
    { provider: 'whatsapp', waId: event.customerId, profileName: null }, at)
  const stream = await tx.commsStream.upsert({ where: { endpointId_externalStreamId: key },
    update: identity ? { identityId: identity.id } : {},
    create: { ...key, identityId: identity?.id, customerAddress: '+' + event.customerId, conversations: { create: { conversation: { create: {
      organizationId: endpoint.organizationId, topic: [...event.text.trim()].slice(0, 80).join('') || '+' + event.customerId,
      assignedUserId: endpoint.personalOwnerUserId,
    } } } } }, select: { id: true, conversations: { select: { conversationId: true } } } })
  const conversationId = stream.conversations[0]?.conversationId
  if (!conversationId || stream.conversations.length !== 1) throw new Error('WHATSAPP_CONVERSATION_UNAVAILABLE')
  await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${conversationId}::uuid FOR UPDATE`
  const stored = await tx.commsMessage.createManyAndReturn({ skipDuplicates: true, data: [{
    conversationId, streamId: stream.id, providerMessageId: event.messageId, kind: 'inbound', body: event.text,
    occurredAt: at, ...(event.media ? { attachmentSummary: pendingCommsAttachments([event.media.kind]),
      whatsAppMediaId: event.media.id } : {}),
  }], select: { id: true } })
  const message = stored[0]
  if (!message) return
  const conversation = await tx.commsConversation.findUniqueOrThrow({ where: { id: conversationId },
    select: { oldestNeedsReplyAt: true, latestMessageAt: true } })
  await tx.commsConversation.update({ where: { id: conversationId }, data: {
    state: 'needs_reply', resolutionOutcome: null, snoozedUntil: null,
    oldestNeedsReplyAt: conversation.oldestNeedsReplyAt
      && conversation.oldestNeedsReplyAt < at ? conversation.oldestNeedsReplyAt : at,
    latestMessageAt: conversation.latestMessageAt
      && conversation.latestMessageAt > at ? conversation.latestMessageAt : at,
    revision: { increment: 1 }, sendFenceRevision: { increment: 1 },
  } })
  if (event.media) await queueCommsAttachmentSync(tx, { messageId: message.id, reason: 'arrival' })
  return { conversationId, streamId: stream.id, messageId: message.id }
}

const settleStatus = async (tx: Prisma.TransactionClient, endpoint: Endpoint, event: Status) => {
  const sendKey = z.string().uuid().safeParse(event.sendKey)
  const outbound = await tx.commsMessage.findFirst({ where: {
    kind: 'outbound', stream: { endpointId: endpoint.id, externalStreamId: event.customerId },
    ...(sendKey.success ? { clientRequestId: sendKey.data, OR: [
      { providerMessageId: null }, { providerMessageId: event.messageId },
    ] } : { providerMessageId: event.messageId }), dispatchedAt: { not: null },
  }, select: { id: true, clientRequestId: true, deliveryState: true, readAt: true, deliveredAt: true } })
  if (!outbound?.clientRequestId || outbound.deliveryState === 'failed') return
  await settleCommsReply(tx, { clientRequestId: outbound.clientRequestId, providerMessageId: event.messageId,
    deliveryState: event.status === 'failed' ? 'failed' : 'sent',
    ...(event.status === 'failed' ? { confirmedDeliveryFailure: true, deliveryErrorCode: 'PROVIDER_FAILED' } : {}) })
  const at = new Date(event.occurredAt)
  if (event.status === 'delivered' || event.status === 'read') {
    await tx.commsMessage.update({ where: { id: outbound.id }, data: {
      deliveredAt: outbound.deliveredAt ?? at, ...(event.status === 'read' ? { readAt: outbound.readAt ?? at } : {}),
    } })
  }
}

/** The signature authenticates Meta. The saved connection and its current owner authorize this number. */
export const importWhatsAppEvent = async (prisma: PrismaClient, event: WhatsAppInboundEvent,
  deps: CommsSourceAuthorityDeps,
  prepareArrival?: (endpointId: string) => Promise<(tx: Prisma.TransactionClient, arrival: CommsAgentArrival) =>
    Promise<void>>) => {
  const source = await prisma.commsEndpoint.findUnique({
    where: { whatsappPhoneId: event.phoneId },
    select: {
      id: true, organizationId: true, teamId: true, audience: true,
      monitorUserId: true, monitorAuthorizationOrigin: true, monitorAuthorityRevision: true,
      status: true, whatsappConnection: true,
    },
  })
  const binding = parseWhatsAppConnection(source?.whatsappConnection)
  if (!source || !binding || binding.businessId !== event.businessId || source.status === 'disconnected') return
  if (!source.monitorUserId) return
  try {
    const consume = await prepareCommsSourceAuthority(prisma, { organizationId: source.organizationId,
      teamId: source.teamId, userId: source.monitorUserId }, source.monitorAuthorizationOrigin, deps)
    const onArrival = event.kind === 'message' && source.audience === 'team' ? await prepareArrival?.(source.id) : undefined
    return await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${source.id}))`
      await tx.$queryRaw`SELECT id FROM comms_endpoints WHERE id = ${source.id}::uuid FOR UPDATE`
      const current = await tx.commsEndpoint.findFirst({ where: { id: source.id, provider: 'whatsapp', status: 'active',
        monitorUserId: source.monitorUserId, monitorAuthorityRevision: source.monitorAuthorityRevision,
        whatsappPhoneId: event.phoneId },
        select: { id: true, organizationId: true, teamId: true, externalAccountId: true, audience: true,
          personalOwnerUserId: true, monitorAuthorizationOrigin: true, whatsappConnection: true } })
      const currentConn = parseWhatsAppConnection(current?.whatsappConnection)
      if (!current || !currentConn || currentConn.businessId !== event.businessId
        || currentConn.phoneId !== event.phoneId || !currentConn.tokenCiphertext
        || !current.audience
        || (current.audience === 'personal' && current.personalOwnerUserId !== source.monitorUserId)) return
      await consume(tx, current.monitorAuthorizationOrigin)
      if (event.kind === 'message') {
        const stored = await storeInbound(tx, current, event)
        // A number waiting to be reconnected keeps its messages but wakes no agent until Meta confirms it again.
        if (stored && current.audience === 'team' && currentConn.subscribedAt) {
          await onArrival?.(tx, { ...stored, endpointId: current.id, organizationId: current.organizationId })
        }
        return stored
      }
      await settleStatus(tx, current, event)
    })
  } catch (error) {
    if (!(error instanceof CommsSourceAuthorityError) || error.status !== 'denied') throw error
    await prisma.commsEndpoint.updateMany({ where: { id: source.id, audience: 'personal',
      monitorUserId: source.monitorUserId, monitorAuthorityRevision: source.monitorAuthorityRevision },
      data: { status: 'disconnected', monitorAuthorityRevision: { increment: 1 } } })
  }
}
