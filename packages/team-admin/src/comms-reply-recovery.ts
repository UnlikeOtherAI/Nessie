import type { Prisma, PrismaClient } from '@prisma/client'

import { recoverIMessageReplyInTransaction } from './imessage-clients-reply.js'
import { settleCommsReply } from './comms-reply-settlement.js'

const ORPHAN_AGE_MS = 2 * 60 * 1000

type RecoveredState = 'pending' | 'dispatching' | 'delivery_unknown' | 'sent' | 'failed'

/**
 * A Meta reply has no send action to consult. A row still `pending` after two
 * minutes was never admitted, so it never reached Meta and fails. A row
 * `dispatching` for two minutes was admitted and may have been sent, so it
 * becomes `delivery_unknown` and keeps its stream claim; the echo settles it
 * if it arrives. Nothing here ever sends again.
 */
const recoverMetaReply = async (
  tx: Prisma.TransactionClient,
  clientRequestId: string,
  message: { deliveryState: RecoveredState | null; createdAt: Date; dispatchedAt: Date | null },
  now: Date,
): Promise<RecoveredState> => {
  const state = message.deliveryState ?? 'pending'
  if (state === 'delivery_unknown') return state
  const since = state === 'dispatching' ? message.dispatchedAt ?? message.createdAt : message.createdAt
  if (since.getTime() > now.getTime() - ORPHAN_AGE_MS) return state
  const next = state === 'dispatching' ? 'delivery_unknown' as const : 'failed' as const
  await settleCommsReply(tx, { clientRequestId, deliveryState: next })
  return next
}

/**
 * Recover a crashed reply without issuing SMTP again. The endpoint/stream
 * locks serialize a no-action expiry with the final dispatch admission: if
 * expiry wins, that late request's stream claim no longer passes the fence.
 */
export const recoverCommsReply = async (
  prisma: PrismaClient,
  clientRequestId: string,
  now = new Date(),
): Promise<'pending' | 'dispatching' | 'delivery_unknown' | 'sent' | 'failed' | null> => {
  const initial = await prisma.commsMessage.findUnique({
    where: { clientRequestId },
    select: {
      streamId: true,
      stream: { select: { endpointId: true } },
      deliveryState: true,
    },
  })
  if (!initial?.streamId || !initial.stream) return null
  const endpointId = initial.stream.endpointId
  const streamId = initial.streamId
  if (initial.deliveryState === 'sent' || initial.deliveryState === 'failed') {
    return initial.deliveryState
  }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpointId}))`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${streamId}))`
    await tx.$queryRaw`SELECT id FROM comms_endpoints WHERE id = ${endpointId}::uuid FOR UPDATE`
    await tx.$queryRaw`SELECT id FROM comms_streams WHERE id = ${streamId}::uuid FOR UPDATE`
    const message = await tx.commsMessage.findUnique({
      where: { clientRequestId },
      select: {
        deliveryState: true, createdAt: true, dispatchedAt: true, streamId: true, sendActionId: true,
      },
    })
    if (!message?.streamId) return null
    if (message.deliveryState === 'sent' || message.deliveryState === 'failed') {
      return message.deliveryState
    }
    const endpoint = await tx.commsEndpoint.findUnique({
      where: { id: endpointId },
      select: { mailboxConnectionId: true, metaPageConnectionId: true, provider: true },
    })
    // An iMessage reply is the owner's Mac's to send: never resent, only explained.
    if (endpoint?.provider === 'imessage') return recoverIMessageReplyInTransaction(tx, clientRequestId, now)
    // A website chat reply never reaches a provider: like an unsent Meta or SMS
    // reply, one still pending past its claim's age fails.
    if (endpoint?.metaPageConnectionId || endpoint?.provider === 'sms' || endpoint?.provider === 'web') {
      return recoverMetaReply(tx, clientRequestId, message, now)
    }
    const action = endpoint?.mailboxConnectionId
      ? await tx.mailboxSendAction.findUnique({
        where: { connectionId_clientRequestId: {
          connectionId: endpoint.mailboxConnectionId, clientRequestId,
        } },
        select: { id: true, state: true, messageId: true, clientRequestId: true },
      })
      : message.sendActionId ? await tx.mailboxSendAction.findUnique({
        where: { id: message.sendActionId },
        select: { id: true, state: true, messageId: true, clientRequestId: true },
      }) : null
    if (action && action.clientRequestId !== clientRequestId) {
      await settleCommsReply(tx, { clientRequestId, deliveryState: 'delivery_unknown' })
      return 'delivery_unknown'
    }
    if (action?.state === 'sent') {
      await settleCommsReply(tx, {
        clientRequestId, deliveryState: 'sent',
        sendActionId: action.id, rfcMessageId: action.messageId,
        providerMessageId: action.messageId,
      })
      return 'sent'
    }
    if (action?.state === 'delivery_unknown' || action?.state === 'dispatching') {
      await settleCommsReply(tx, {
        clientRequestId, deliveryState: action.state,
        sendActionId: action.id, rfcMessageId: action.messageId,
      })
      return action.state
    }
    if (!endpoint?.mailboxConnectionId) {
      // A detached account cannot disprove SMTP delivery. Retain the claim
      // for human resolution, even if its last action was only ready.
      await settleCommsReply(tx, { clientRequestId, deliveryState: 'delivery_unknown' })
      return 'delivery_unknown'
    }
    if (message.createdAt.getTime() > now.getTime() - ORPHAN_AGE_MS) {
      return message.deliveryState ?? 'pending'
    }
    await settleCommsReply(tx, {
      clientRequestId, deliveryState: 'failed',
      sendActionId: action?.id ?? null,
      rfcMessageId: action?.messageId ?? null,
    })
    return 'failed'
  })
}

/** Sweep only stale unresolved rows; another worker or retry can safely race. */
export const sweepStaleCommsReplies = async (
  prisma: PrismaClient,
  now = new Date(),
): Promise<number> => {
  const candidates = await prisma.commsMessage.findMany({
    where: {
      kind: 'outbound',
      clientRequestId: { not: null },
      deliveryState: { in: ['pending', 'dispatching'] },
      createdAt: { lte: new Date(now.getTime() - ORPHAN_AGE_MS) },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 50,
    select: { clientRequestId: true },
  })
  for (const candidate of candidates) {
    if (candidate.clientRequestId) {
      await recoverCommsReply(prisma, candidate.clientRequestId, now)
    }
  }
  return candidates.length
}
