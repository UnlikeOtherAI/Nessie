import type { Prisma, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { notificationPreview } from '@nessie/runtime'
import { NESSIE_SUPPORT_NAME, NESSIE_SUPPORT_REPORT_MAX_CHARS, PushDispatchJobPayloadSchema } from '@nessie/schemas'

import { ensureDefaultThread } from './channel-records.js'
import { humanMayDispatchReply } from './comms-human-reply.js'
import { claimCommsReply, type CommsReplyClaimInput } from './comms-reply-admission.js'
import { recoverCommsReply } from './comms-reply-recovery.js'
import { settleCommsReply } from './comms-reply-settlement.js'
import { ensureNessieSupportAgentInTransaction } from './nessie-support-home.js'

/*
 * A reply on the Nessie Support channel (docs/standards/nessie-support.md).
 * There is no provider to call: the reply is posted into the reporter's own
 * Nessie Support direct message, authored by their organisation's "Nessie
 * Support" agent, in the same transaction that settles it `sent`. So it is the
 * claim and fences every Clients channel has, then one admission transaction
 * under the endpoint, stream and conversation locks. Only a person replies
 * here; agents do not answer reporters on their own.
 */

export type CommsNessieSupportReplyErrorCode =
  | 'SEND_KEY_REUSED'
  | 'REPLY_UNAVAILABLE'
  | 'MESSAGE_TOO_LONG'
  | 'CONVERSATION_CHANGED'
  | 'REPLY_LIMIT_REACHED'
  /** The reporter's direct message is gone, with their team or account. */
  | 'REPORTER_UNAVAILABLE'

export class CommsNessieSupportReplyError extends Error {
  constructor(readonly code: CommsNessieSupportReplyErrorCode) {
    super(code)
    this.name = 'CommsNessieSupportReplyError'
  }
}

/** Where a reply landed in the reporter's team, for the caller's notices after commit. */
export type NessieSupportDelivery = {
  organizationId: string
  channelId: string
  threadId: string
  messageId: string
  /** The report cards whose reporter now has an answer. */
  answeredCardIds: string[]
  /** The reporter's link, and whether they still wait for a CRM identity to be written as. */
  linkId: string
  crmIdentityMissing: boolean
}

export type CommsNessieSupportReplyInput = Omit<CommsReplyClaimInput, 'endpointId' | 'attachments'> & {
  /** The caller's own standing to reply, asked after the claim and before admission. */
  authorize: () => Promise<boolean>
  /** Queue the reporter's notices inside the delivering transaction. */
  onDelivered?: (tx: Prisma.TransactionClient, delivery: NessieSupportDelivery) => Promise<void>
}

export type CommsNessieSupportReplyResult = {
  messageId: string
  deliveryState: 'pending' | 'dispatching' | 'delivery_unknown' | 'sent' | 'failed' | null
  delivery: NessieSupportDelivery | null
}

const deliver = async (tx: Prisma.TransactionClient, streamId: string, body: string, commsMessageId: string,
  now: Date): Promise<NessieSupportDelivery | null> => {
  const link = await tx.commsNessieSupportLink.findUnique({
    where: { streamId },
    select: {
      id: true, sourceOrganizationId: true, sourceUserId: true, crmCapturedAt: true, crmIdentityUserId: true,
      supportChannel: { select: { id: true, deletedAt: true, members: { select: { userId: true } } } },
    },
  })
  const channel = link?.supportChannel
  if (!link || !channel || channel.deletedAt) return null
  if (!channel.members.some((member) => member.userId === link.sourceUserId)) return null
  const agentId = await ensureNessieSupportAgentInTransaction(tx, link.sourceOrganizationId)
  const threadId = await ensureDefaultThread(tx, channel.id)
  const message = await tx.message.create({
    data: {
      threadId, agentId, role: 'assistant', content: body,
      metadata: { nessieSupport: { commsMessageId } },
    },
    select: { id: true },
  })
  await tx.thread.update({ where: { id: threadId }, data: { updatedAt: now } })
  await enqueueQueueJob(tx, {
    topic: 'push.dispatch',
    idempotencyKey: `push:${message.id}`,
    payload: PushDispatchJobPayloadSchema.parse({
      authorName: NESSIE_SUPPORT_NAME, channelId: channel.id, threadId, messageId: message.id,
      organizationId: link.sourceOrganizationId, contentSnippet: notificationPreview(body, 140),
      recipientUserIds: [link.sourceUserId], mentionUserIds: [link.sourceUserId],
    }),
  })
  const answered = await tx.feedback.findMany({
    where: { supportChannelId: channel.id, repliedAt: null }, select: { id: true, cardId: true },
  })
  if (answered.length > 0) {
    await tx.feedback.updateMany({ where: { id: { in: answered.map((row) => row.id) } }, data: { repliedAt: now } })
  }
  return {
    organizationId: link.sourceOrganizationId, channelId: channel.id, threadId, messageId: message.id,
    answeredCardIds: answered.flatMap((row) => row.cardId ? [row.cardId] : []),
    linkId: link.id,
    crmIdentityMissing: !link.crmCapturedAt && !link.crmIdentityUserId,
  }
}

export const sendCommsNessieSupportReply = async (
  prisma: PrismaClient,
  input: CommsNessieSupportReplyInput,
): Promise<CommsNessieSupportReplyResult> => {
  if (input.author.kind !== 'person') throw new CommsNessieSupportReplyError('REPLY_UNAVAILABLE')
  const previous = await prisma.commsMessage.findUnique({ where: { clientRequestId: input.idempotencyKey } })
  if (previous) {
    if (previous.conversationId !== input.conversationId || previous.streamId !== input.streamId
      || previous.body !== input.body) throw new CommsNessieSupportReplyError('SEND_KEY_REUSED')
    if (!await input.authorize()) throw new CommsNessieSupportReplyError('REPLY_UNAVAILABLE')
    const deliveryState = await recoverCommsReply(prisma, input.idempotencyKey)
    return { messageId: previous.id, deliveryState, delivery: null }
  }
  const length = [...input.body].length
  if (length === 0 || length > NESSIE_SUPPORT_REPORT_MAX_CHARS) throw new CommsNessieSupportReplyError('MESSAGE_TOO_LONG')
  const stream = await prisma.commsStream.findFirst({
    where: {
      id: input.streamId,
      conversations: { some: { conversationId: input.conversationId } },
      endpoint: { organizationId: input.organizationId, provider: 'nessie' },
    },
    select: { endpointId: true, endpoint: { select: { status: true } } },
  })
  if (!stream || stream.endpoint.status !== 'active') throw new CommsNessieSupportReplyError('REPLY_UNAVAILABLE')
  const { endpointId } = stream
  const userId = input.author.userId

  const claim = await claimCommsReply(prisma, { ...input, endpointId })
  if (claim === 'changed') throw new CommsNessieSupportReplyError('CONVERSATION_CHANGED')
  if (claim === 'limit') throw new CommsNessieSupportReplyError('REPLY_LIMIT_REACHED')

  const fail = (code: CommsNessieSupportReplyErrorCode) => prisma.$transaction((tx) => settleCommsReply(tx, {
    clientRequestId: input.idempotencyKey, deliveryState: 'failed', deliveryErrorCode: code,
  }))
  let authorized: boolean
  try {
    authorized = await input.authorize()
  } catch (error) {
    await fail('REPLY_UNAVAILABLE')
    throw error
  }
  if (!authorized) {
    await fail('REPLY_UNAVAILABLE')
    throw new CommsNessieSupportReplyError('REPLY_UNAVAILABLE')
  }

  const now = input.now ?? new Date()
  type Outcome = CommsNessieSupportReplyErrorCode | NessieSupportDelivery
  const outcome = await prisma.$transaction(async (tx): Promise<Outcome> => {
    // Endpoint, stream, then conversation: the order intake, claim, settlement and recovery take.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpointId}))`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.streamId}))`
    await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${input.conversationId}::uuid FOR UPDATE`
    const [endpoint, currentStream, conversation, message] = await Promise.all([
      tx.commsEndpoint.findUnique({ where: { id: endpointId }, select: { status: true, provider: true } }),
      tx.commsStream.findUnique({
        where: { id: input.streamId }, select: { sendClaimId: true, sendClaimFenceRevision: true },
      }),
      tx.commsConversation.findFirst({
        where: {
          id: input.conversationId, organizationId: input.organizationId,
          sendFenceRevision: input.expectedSendFenceRevision,
        },
        select: { assignedUserId: true },
      }),
      tx.commsMessage.findUnique({
        where: { clientRequestId: input.idempotencyKey }, select: { id: true, deliveryState: true },
      }),
    ])
    const refuse = async (code: CommsNessieSupportReplyErrorCode): Promise<CommsNessieSupportReplyErrorCode> => {
      await settleCommsReply(tx, { clientRequestId: input.idempotencyKey, deliveryState: 'failed', deliveryErrorCode: code })
      return code
    }
    if (!endpoint || endpoint.provider !== 'nessie' || endpoint.status !== 'active'
      || currentStream?.sendClaimId !== input.idempotencyKey
      || currentStream.sendClaimFenceRevision !== input.expectedSendFenceRevision
      || !conversation || message?.deliveryState !== 'pending'
      || !await humanMayDispatchReply(tx, endpointId, userId, conversation.assignedUserId)) {
      return refuse('REPLY_UNAVAILABLE')
    }
    const delivery = await deliver(tx, input.streamId, input.body, message.id, now)
    if (!delivery) return refuse('REPORTER_UNAVAILABLE')
    await tx.commsMessage.update({ where: { id: message.id }, data: { dispatchedAt: now } })
    await settleCommsReply(tx, { clientRequestId: input.idempotencyKey, deliveryState: 'sent' })
    await input.onDelivered?.(tx, delivery)
    return delivery
  })
  if (typeof outcome === 'string') throw new CommsNessieSupportReplyError(outcome)
  const message = await prisma.commsMessage.findUniqueOrThrow({
    where: { clientRequestId: input.idempotencyKey }, select: { id: true, deliveryState: true },
  })
  return { messageId: message.id, deliveryState: message.deliveryState, delivery: outcome }
}
