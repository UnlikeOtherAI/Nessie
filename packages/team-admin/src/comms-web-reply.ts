import type { Prisma, PrismaClient } from '@prisma/client'
import {
  CLIENTS_AGENT_REPLY_CAPS,
  WEBSITE_CHAT_REPLY_MAX_CHARS,
  WebsiteChatLimitsSchema,
} from '@nessie/schemas'

import { claimCommsReply, type CommsReplyClaimInput } from './comms-reply-admission.js'
import { commsAgentRoleAuthorized, findAgentChannelRole } from './comms-channel-responder.js'
import { recoverCommsReply } from './comms-reply-recovery.js'
import { settleCommsReply } from './comms-reply-settlement.js'

/*
 * A reply on a website chat (docs/plans/2026-10-16-website-chat/api.md →
 * "Replies and events"). There is no provider to call: the visitor's widget
 * reads the store. So the send is the same claim, fences, takeover and agent
 * limits every Clients channel has, then one admission transaction that
 * rechecks them under the endpoint, stream and conversation locks, counts an
 * agent's reply against the widget's day, settles the row `sent` and writes
 * the event the widget polls — all or nothing. A web reply never sits in
 * `dispatching`, and is never `delivery_unknown`.
 */

export type CommsWebReplyErrorCode =
  | 'SEND_KEY_REUSED'
  | 'REPLY_UNAVAILABLE'
  | 'MESSAGE_TOO_LONG'
  | 'CONVERSATION_CHANGED'
  | 'REPLY_LIMIT_REACHED'
  /** The widget's automatic replies for this UTC day are used up. */
  | 'WIDGET_DAILY_LIMIT_REACHED'
  /** A manager paused the widget's automatic replies. */
  | 'AUTO_REPLIES_PAUSED'

export class CommsWebReplyError extends Error {
  constructor(readonly code: CommsWebReplyErrorCode) {
    super(code)
    this.name = 'CommsWebReplyError'
  }
}

export type CommsWebReplyInput = Omit<CommsReplyClaimInput, 'endpointId' | 'attachments'> & {
  /** The caller's own standing to reply, asked after the claim and before admission. */
  authorize: () => Promise<boolean>
}

export type CommsWebReplyResult = {
  messageId: string
  deliveryState: 'pending' | 'dispatching' | 'delivery_unknown' | 'sent' | 'failed' | null
}

const utcDay = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))

/**
 * Takes one of the widget's automatic replies for the current UTC day. Called
 * only inside the admission transaction, under the endpoint lock, so two runs
 * cannot both take the last one.
 */
const takeWidgetAutoReply = async (
  tx: Prisma.TransactionClient,
  endpointId: string,
  now: Date,
): Promise<'taken' | 'WIDGET_DAILY_LIMIT_REACHED' | 'AUTO_REPLIES_PAUSED' | 'REPLY_UNAVAILABLE'> => {
  const widget = await tx.commsWebsiteChatWidget.findUnique({
    where: { endpointId },
    select: { limits: true, autoRepliesDay: true, autoRepliesCount: true },
  })
  if (!widget) return 'REPLY_UNAVAILABLE'
  const limits = WebsiteChatLimitsSchema.parse(widget.limits)
  if (limits.autoRepliesPaused) return 'AUTO_REPLIES_PAUSED'
  const day = utcDay(now)
  const used = widget.autoRepliesDay?.getTime() === day.getTime() ? widget.autoRepliesCount : 0
  if (used >= limits.autoRepliesPerDay) return 'WIDGET_DAILY_LIMIT_REACHED'
  await tx.commsWebsiteChatWidget.update({
    where: { endpointId },
    data: { autoRepliesDay: day, autoRepliesCount: used + 1 },
  })
  return 'taken'
}

/** The author may still send here: a person owns the conversation, or an agent holds its role. */
const authorStillSends = async (
  tx: Prisma.TransactionClient,
  input: CommsWebReplyInput,
  endpointId: string,
  conversation: { assignedUserId: string | null; automationPausedAt: Date | null },
): Promise<boolean> => {
  if (input.author.kind === 'person') {
    const grant = await tx.commsEndpointGrant.findUnique({
      where: { endpointId_userId: { endpointId, userId: input.author.userId } },
      select: { role: true },
    })
    return conversation.assignedUserId === input.author.userId && grant !== null
  }
  // A person always wins: an assigned or paused conversation accepts no agent send.
  if (conversation.assignedUserId !== null || conversation.automationPausedAt !== null) return false
  const role = await findAgentChannelRole(tx, { endpointId, agentId: input.author.agentId })
  return role !== null && await commsAgentRoleAuthorized(tx, {
    endpointId, grantedByUserId: role.grantorUserId, organizationId: input.organizationId,
  })
}

export const sendCommsWebReply = async (
  prisma: PrismaClient,
  input: CommsWebReplyInput,
): Promise<CommsWebReplyResult> => {
  const previous = await prisma.commsMessage.findUnique({ where: { clientRequestId: input.idempotencyKey } })
  if (previous) {
    if (previous.conversationId !== input.conversationId || previous.streamId !== input.streamId
      || previous.body !== input.body) throw new CommsWebReplyError('SEND_KEY_REUSED')
    if (!await input.authorize()) throw new CommsWebReplyError('REPLY_UNAVAILABLE')
    return { messageId: previous.id, deliveryState: await recoverCommsReply(prisma, input.idempotencyKey) }
  }
  const length = [...input.body].length
  if (length === 0 || length > WEBSITE_CHAT_REPLY_MAX_CHARS) throw new CommsWebReplyError('MESSAGE_TOO_LONG')
  const stream = await prisma.commsStream.findFirst({
    where: {
      id: input.streamId,
      conversations: { some: { conversationId: input.conversationId } },
      endpoint: { organizationId: input.organizationId, provider: 'web' },
    },
    select: { endpointId: true, endpoint: { select: { status: true } } },
  })
  if (!stream || stream.endpoint.status !== 'active') throw new CommsWebReplyError('REPLY_UNAVAILABLE')
  const { endpointId } = stream

  const claim = await claimCommsReply(prisma, {
    ...input,
    endpointId,
    // The caller cannot remove an agent's per-conversation limits.
    ...(input.author.kind === 'agent' ? { limits: {
      perHour: CLIENTS_AGENT_REPLY_CAPS.perConversationPerHour,
      perDay: CLIENTS_AGENT_REPLY_CAPS.perConversationPerDay,
    } } : {}),
  })
  if (claim === 'changed') throw new CommsWebReplyError('CONVERSATION_CHANGED')
  if (claim === 'limit') throw new CommsWebReplyError('REPLY_LIMIT_REACHED')

  const fail = (code: CommsWebReplyErrorCode) => prisma.$transaction((tx) => settleCommsReply(tx, {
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
    throw new CommsWebReplyError('REPLY_UNAVAILABLE')
  }

  const now = input.now ?? new Date()
  const outcome = await prisma.$transaction(async (tx): Promise<CommsWebReplyErrorCode | 'sent'> => {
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
        select: { assignedUserId: true, automationPausedAt: true },
      }),
      tx.commsMessage.findUnique({
        where: { clientRequestId: input.idempotencyKey }, select: { id: true, deliveryState: true },
      }),
    ])
    const refuse = async (code: CommsWebReplyErrorCode): Promise<CommsWebReplyErrorCode> => {
      await settleCommsReply(tx, {
        clientRequestId: input.idempotencyKey, deliveryState: 'failed', deliveryErrorCode: code,
      })
      return code
    }
    if (!endpoint || endpoint.provider !== 'web' || endpoint.status !== 'active'
      || currentStream?.sendClaimId !== input.idempotencyKey
      || currentStream.sendClaimFenceRevision !== input.expectedSendFenceRevision
      || !conversation || message?.deliveryState !== 'pending'
      || !await authorStillSends(tx, input, endpointId, conversation)) return refuse('REPLY_UNAVAILABLE')
    if (input.author.kind === 'agent') {
      const taken = await takeWidgetAutoReply(tx, endpointId, now)
      if (taken !== 'taken') return refuse(taken)
    }
    await tx.commsMessage.update({ where: { id: message.id }, data: { dispatchedAt: now } })
    await settleCommsReply(tx, { clientRequestId: input.idempotencyKey, deliveryState: 'sent' })
    // Under the conversation's row lock until commit: the event id order is the commit order.
    await tx.commsWebsiteChatEvent.create({
      data: { conversationId: input.conversationId, messageId: message.id, kind: 'message' },
    })
    return 'sent'
  })
  if (outcome !== 'sent') throw new CommsWebReplyError(outcome)
  const message = await prisma.commsMessage.findUniqueOrThrow({
    where: { clientRequestId: input.idempotencyKey }, select: { id: true, deliveryState: true },
  })
  return { messageId: message.id, deliveryState: message.deliveryState }
}
