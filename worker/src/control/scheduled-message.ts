import type { Prisma, PrismaClient } from '@prisma/client'
import { isJsonRecord, publishMessageEnvelope, type MessageEnvelopePublisher } from '@nessie/runtime'
import { parseChannelId, parseThreadId, readTicketProgress } from '@nessie/schemas'
import { persistAgentNoticeMessage, SCHEDULED_MESSAGE_PUBLISH_TOPIC } from '@nessie/team-admin/agent-notice-message'
import { announceFirstVisibleMessage } from '@nessie/team-admin/agent-source-conversation'
import { z } from 'zod'
import { BasisScopeSchema, PrivateConversationSourceSchema } from '../run/execute/disclosure-basis.js'

const ScheduledMessageSchema = z.object({
  content: z.string().min(1),
  onBehalfOfUserId: z.string().min(1).optional(),
  basis: z.array(BasisScopeSchema),
  privateSources: z.array(PrivateConversationSourceSchema),
})
export type ScheduledMessage = z.infer<typeof ScheduledMessageSchema>
export { SCHEDULED_MESSAGE_PUBLISH_TOPIC }
export const ScheduledMessagePublishJobSchema = z.object({
  messageId: z.string().uuid(), boundWorkId: z.string().uuid().optional(),
})

export const readScheduledMessage = (config: unknown): ScheduledMessage | null => {
  if (!isJsonRecord(config) || config['scheduledMessage'] === undefined) return null
  return ScheduledMessageSchema.parse(config['scheduledMessage'])
}

/**
 * Commit an already-authorized agent message and its delivery outboxes.
 * The caller supplies its durable receipt UUID as messageId and commits its
 * receipt in this transaction. A retry or racing delivery cannot duplicate it.
 * One writer for every such message (`persistAgentNoticeMessage`).
 */
export const persistScheduledAgentMessage = async (
  tx: Prisma.TransactionClient,
  input: {
    messageId: string
    agentId: string
    channelId: string
    threadId: string
    organizationId: string
    message: ScheduledMessage
    metadata?: Prisma.InputJsonObject
    /** Quiet in-app delivery must never wake a sleeping recipient. Defaults to normal. */
    push?: 'none' | 'normal'
  },
): Promise<void> => {
  const { message, ...rest } = input
  await persistAgentNoticeMessage(tx, { ...rest, content: message.content, basis: message.basis,
    privateSources: message.privateSources,
    ...(message.onBehalfOfUserId ? { onBehalfOfUserId: message.onBehalfOfUserId } : {}) })
}

/** The occurrence receipt, exact message and publishing outbox commit together. */
export const deliverScheduledMessage = async (
  tx: Prisma.TransactionClient,
  input: {
    trigger: { id: string; agentId: string; targetChannelId: string }
    /** The occurrence's thread (`run_thread_id`): where the trigger reports, in its target's room. */
    runThreadId: string
    deliveryId: string
    /** Private authorization evidence belongs to the delivery, outside recipient-visible metadata. */
    projectionGrantId?: string
    organizationId: string
    message: ScheduledMessage
  },
): Promise<void> => {
  const { trigger } = input
  await persistScheduledAgentMessage(tx, { messageId: input.deliveryId, agentId: trigger.agentId,
    channelId: trigger.targetChannelId, threadId: input.runThreadId, organizationId: input.organizationId,
    message: input.message, ...(input.projectionGrantId ? {} : { metadata: { scheduledTriggerId: trigger.id } }) })
  await tx.agentTriggerDelivery.update({ where: { id: input.deliveryId },
    data: { status: 'delivered', deliveredAt: new Date(), result: { messageId: input.deliveryId,
      ...(input.projectionGrantId ? { projectionGrantId: input.projectionGrantId } : {}) } } })
  await tx.agentTrigger.update({ where: { id: trigger.id }, data: { lastFiredAt: new Date() } })
}

/**
 * Retryable, idempotent realtime publishing outbox; restricted messages carry
 * no preview. A reply announces as `message.reply` with its root's reply
 * metadata as it is now, as every reply writer does — except a restricted
 * reply, whose counts are metadata of a withheld row: only its readers refetch
 * them (`deepwater-announce.ts`, the run executor's rule).
 */
export const publishScheduledMessage = async (
  prisma: PrismaClient, publisher: MessageEnvelopePublisher, messageId: string, boundWorkId?: string,
): Promise<void> => {
  const key = boundWorkId ? `ticket-bound:${messageId}:${boundWorkId}` : `scheduled-message:${messageId}`
  // A queue acknowledgement may be lost after the replay event committed.
  // Do not rebuild its immutable payload from a message somebody since edited.
  if (await prisma.realtimeEvent.findUnique({ where: { idempotencyKey: key }, select: { id: true } })) return
  const message = await prisma.message.findUnique({ where: { id: messageId },
    select: { id: true, metadata: true, content: true, role: true, agentId: true, threadId: true,
      deletedAt: true, createdAt: true,
      basisScopes: { select: { scopeId: true }, take: 1 },
      rootMessage: { select: { id: true, replyCount: true, lastReplyAt: true, replyParticipantIds: true } },
      thread: { select: { channelId: true, channel: { select: { deletedAt: true } } } } },
  })
  if (!message || message.deletedAt || message.thread.channel.deletedAt) return
  const scopes = [{ kind: 'channel' as const, channelId: parseChannelId(message.thread.channelId) }]
  const root = message.rootMessage
  const card = readTicketProgress(message.metadata)
  if (boundWorkId && (card?.schemaVersion !== 1 || card.workId !== boundWorkId)) return
  // A content-free refresh reaches open transcripts without a new-message toast.
  if (!root && message.role === 'assistant' && card) {
    await publisher.publishWs(scopes, {
      event: 'message.updated', idempotencyKey: key,
      data: { messageId, threadId: parseThreadId(message.threadId), restricted: true,
        editedAt: message.createdAt.toISOString() },
    })
  } else await publishMessageEnvelope(publisher, scopes, {
    channelId: message.thread.channelId, threadId: message.threadId,
    message: { id: message.id, content: message.content, role: message.role, agentId: message.agentId,
      restricted: message.basisScopes.length > 0 },
    ...(root ? { rootMessageId: root.id } : {}),
  }, { idempotencyKey: key, timestamp: message.createdAt.toISOString() })
  // A ticket card or a scheduled message may be the first thing said in a bound or report conversation of an
  // agent DM, which lists it from then on. Content-free, so a restricted message announces it too.
  if (!root && !boundWorkId) {
    await announceFirstVisibleMessage(prisma, publisher, { threadId: message.threadId, since: message.createdAt })
  }
  if (!root || message.basisScopes.length > 0) return
  await publisher.publishWs(scopes, {
    event: 'message.reply.meta',
    idempotencyKey: `${key}:meta`,
    data: { channelId: message.thread.channelId, threadId: parseThreadId(message.threadId), rootMessageId: root.id,
      replyCount: root.replyCount, lastReplyAt: root.lastReplyAt?.toISOString(),
      replyParticipantIds: root.replyParticipantIds },
  })
}
