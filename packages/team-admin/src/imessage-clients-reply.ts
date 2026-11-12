import type { Prisma, PrismaClient } from '@prisma/client'
import {
  executorTakesWork, IMESSAGE_EXECUTOR_SELECT, IMESSAGE_HANDED_TO_MAC, IMESSAGE_UNCOLLECTED_MS as UNCOLLECTED_MS,
  imessageAddressOf, imessageInForce,
} from '@nessie/executor-manage'
import {
  ExecutorIMessageHandleSchema, ExecutorIMessageSendTextSchema, type ExecutorIMessageOutboxResult,
} from '@nessie/schemas'

import { claimCommsReply, type CommsReplyClaimInput } from './comms-reply-admission.js'
import { settleCommsReply } from './comms-reply-settlement.js'

/**
 * A Clients reply from the owner's Mac (docs/standards/imessage.md → "Clients
 * replies"). Everything that would make it fail is checked before the reply
 * is claimed, so a refusal leaves the draft exactly as it was. A claimed reply
 * waits as `dispatching` until the Mac collects it in its next heartbeat
 * (`takeIMessageOutboxInTransaction`), which happens once; the Mac's report settles it.
 */
/** A reply the Mac collected but never reported on in this long may or may not have gone. */
const UNREPORTED_MS = 10 * 60_000

export type IMessageReplyErrorCode = 'REPLY_UNAVAILABLE' | 'IMESSAGE_OFF' | 'IMESSAGE_MAC_OFFLINE'
  | 'IMESSAGE_GROUP_REPLY' | 'IMESSAGE_ASSISTANT_ONLY' | 'MESSAGE_TOO_LONG' | 'CONVERSATION_CHANGED'
  | 'SEND_KEY_REUSED'

export class IMessageReplyError extends Error {
  constructor(readonly code: IMessageReplyErrorCode, message: string) {
    super(message)
    this.name = 'IMessageReplyError'
  }
}

export type IMessageReplyInput = Omit<CommsReplyClaimInput, 'endpointId' | 'attachments'> & {
  authorize: () => Promise<boolean>
}

const wakeMac = (prisma: PrismaClient, executorId: string) =>
  prisma.$executeRaw`SELECT nessie_executor_daemon_wake(${executorId}::uuid, 'heartbeat', false)`

export const sendCommsIMessageReply = async (
  prisma: PrismaClient, input: IMessageReplyInput, now = new Date(),
): Promise<{ messageId: string; deliveryState: 'dispatching' }> => {
  if (input.author.kind !== 'person') {
    throw new IMessageReplyError('REPLY_UNAVAILABLE', 'Agents send iMessages with their own tool.')
  }
  const authorUserId = input.author.userId
  // The very schema the Mac checks, so nothing claimed here is refused there.
  if (!ExecutorIMessageSendTextSchema.safeParse(input.body).success) {
    throw new IMessageReplyError('MESSAGE_TOO_LONG', 'An iMessage from Nessie is 1 to 4,000 characters; an emoji counts as two.')
  }
  const stream = await prisma.commsStream.findFirst({
    where: { id: input.streamId, conversations: { some: { conversationId: input.conversationId } },
      endpoint: { organizationId: input.organizationId, provider: 'imessage', ownerUserId: authorUserId } },
    select: { endpointId: true, customerAddress: true, endpoint: { select: { status: true } } },
  })
  const row = stream && await prisma.executorIMessage.findFirst({
    where: { commsEndpointId: stream.endpointId, ownerUserId: authorUserId },
    include: { executor: { select: IMESSAGE_EXECUTOR_SELECT } },
  })
  if (!stream || stream.endpoint.status !== 'active' || !row) {
    throw new IMessageReplyError('REPLY_UNAVAILABLE', 'Only the owner of this Mac sends from it.')
  }
  if (!ExecutorIMessageHandleSchema.safeParse(stream.customerAddress).success) {
    throw new IMessageReplyError('IMESSAGE_GROUP_REPLY', 'Replies from Nessie go to one person; answer this group in Messages.')
  }
  // The Mac collects Clients replies only in Clients mode (`executorIMessageOutboxInTransaction`).
  if (row.mode !== 'clients') {
    throw new IMessageReplyError('IMESSAGE_ASSISTANT_ONLY', 'iMessage on this Mac goes only to your Personal '
      + 'Assistant now, so Clients cannot send it. Ask your Personal Assistant, or change where messages go '
      + 'on the Mac\'s page.')
  }
  if (!await imessageInForce(prisma, row.executor, row)) {
    throw new IMessageReplyError('IMESSAGE_OFF', 'iMessage is off for this Mac, or the Mac is shared.')
  }
  if (!executorTakesWork(row.executor, now)) {
    throw new IMessageReplyError('IMESSAGE_MAC_OFFLINE',
      'Your Mac is off, asleep or paused, so nothing was sent. Your message is still here.')
  }
  const claim = await claimCommsReply(prisma, { ...input, endpointId: stream.endpointId })
  if (claim !== 'claimed') throw new IMessageReplyError('CONVERSATION_CHANGED', 'A new message changed this conversation.')
  const fail = () => prisma.$transaction((tx) => settleCommsReply(tx, {
    clientRequestId: input.idempotencyKey, deliveryState: 'failed', deliveryErrorCode: 'REPLY_UNAVAILABLE',
  }))
  if (!await input.authorize().catch(async (error: unknown) => { await fail(); throw error })) {
    await fail()
    throw new IMessageReplyError('REPLY_UNAVAILABLE', 'You can no longer send from this channel.')
  }
  const message = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${stream.endpointId}))`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.streamId}))`
    const pending = await tx.commsMessage.findUnique({
      where: { clientRequestId: input.idempotencyKey }, select: { id: true, deliveryState: true },
    })
    if (pending?.deliveryState !== 'pending') return null
    return tx.commsMessage.update({ where: { id: pending.id }, data: {
      deliveryState: 'dispatching', dispatchedAt: now, authorLabel: imessageAddressOf(row),
    }, select: { id: true } })
  })
  if (!message) throw new IMessageReplyError('CONVERSATION_CHANGED', 'A new message changed this conversation.')
  await wakeMac(prisma, row.executorId)
  return { messageId: message.id, deliveryState: 'dispatching' }
}

/**
 * The Mac reads its own sent message back from chat.db, so its copy may be
 * stored before the reply settles. The reply is the message: remove the copy
 * first, as Meta's echo is (`comms-meta-reply.ts`), or the two would clash on
 * the stream's provider id.
 */
const removeEcho = async (
  tx: Prisma.TransactionClient, endpointId: string, streamId: string, guid: string,
): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpointId}))`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${streamId}))`
  await tx.commsMessage.deleteMany({
    where: { streamId, providerMessageId: guid, kind: 'outbound', clientRequestId: null },
  })
}

/** The Mac's report on what it was handed. A sent reply keeps the address chat.db says it left from. */
export const settleIMessageOutboxInTransaction = async (
  tx: Prisma.TransactionClient, commsEndpointId: string, results: readonly ExecutorIMessageOutboxResult[],
): Promise<string[]> => {
  const settled: string[] = []
  for (const result of results) {
    const message = await tx.commsMessage.findFirst({
      where: { id: result.id, stream: { endpointId: commsEndpointId }, providerDeliveryStatus: IMESSAGE_HANDED_TO_MAC },
      select: { id: true, clientRequestId: true, deliveryState: true, streamId: true },
    })
    if (!message?.clientRequestId || !message.streamId) continue
    if (message.deliveryState === 'dispatching' || message.deliveryState === 'delivery_unknown') {
      if (result.outcome === 'sent') {
        if (result.from) await tx.commsMessage.update({ where: { id: message.id }, data: { authorLabel: result.from } })
        if (result.messageGuid) await removeEcho(tx, commsEndpointId, message.streamId, result.messageGuid)
        await settleCommsReply(tx, { clientRequestId: message.clientRequestId, deliveryState: 'sent',
          ...(result.messageGuid ? { providerMessageId: result.messageGuid } : {}) })
      } else if (result.outcome === 'unknown') {
        // Messages never answered: it may have gone. Uncertain, never failed, never resent.
        await settleCommsReply(tx, { clientRequestId: message.clientRequestId, deliveryState: 'delivery_unknown' })
      } else {
        await settleCommsReply(tx, { clientRequestId: message.clientRequestId, deliveryState: 'failed',
          deliveryErrorCode: result.code })
      }
    }
    settled.push(result.id)
  }
  return settled
}

/** Recovery of an iMessage reply nobody settled: never resent, only explained. */
export const recoverIMessageReplyInTransaction = async (
  tx: Prisma.TransactionClient, clientRequestId: string, now: Date,
) => {
  const message = await tx.commsMessage.findUnique({ where: { clientRequestId },
    select: { deliveryState: true, createdAt: true, dispatchedAt: true, providerDeliveryStatus: true } })
  if (!message) return null
  if (message.deliveryState === 'pending' && message.createdAt.getTime() < now.getTime() - UNCOLLECTED_MS
    || message.deliveryState === 'dispatching' && message.providerDeliveryStatus !== IMESSAGE_HANDED_TO_MAC
      && (message.dispatchedAt?.getTime() ?? 0) < now.getTime() - UNCOLLECTED_MS) {
    await settleCommsReply(tx, { clientRequestId, deliveryState: 'failed', deliveryErrorCode: 'IMESSAGE_MAC_OFFLINE' })
    return 'failed' as const
  }
  if (message.deliveryState === 'dispatching' && (message.dispatchedAt?.getTime() ?? 0) < now.getTime() - UNREPORTED_MS) {
    await settleCommsReply(tx, { clientRequestId, deliveryState: 'delivery_unknown' })
    return 'delivery_unknown' as const
  }
  return message.deliveryState ?? 'pending'
}
