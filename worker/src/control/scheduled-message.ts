import type { Prisma, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  insertMessageBasis, insertMessageDisclosureSources, isJsonRecord,
  notificationPreview, publishMessageEnvelope, type MessageEnvelopePublisher,
} from '@nessie/runtime'
import { parseChannelId } from '@nessie/schemas'
import { z } from 'zod'
import { BasisScopeSchema, PrivateConversationSourceSchema } from '../run/execute/disclosure-basis.js'

const ScheduledMessageSchema = z.object({
  content: z.string().min(1),
  onBehalfOfUserId: z.string().min(1).optional(),
  basis: z.array(BasisScopeSchema),
  privateSources: z.array(PrivateConversationSourceSchema),
})
export type ScheduledMessage = z.infer<typeof ScheduledMessageSchema>
export const SCHEDULED_MESSAGE_PUBLISH_TOPIC = 'scheduled-message.publish'
export const ScheduledMessagePublishJobSchema = z.object({ messageId: z.string().uuid() })

export const readScheduledMessage = (config: unknown): ScheduledMessage | null => {
  if (!isJsonRecord(config) || config['scheduledMessage'] === undefined) return null
  return ScheduledMessageSchema.parse(config['scheduledMessage'])
}

/**
 * Commit an already-authorized agent message and its delivery outboxes.
 * The caller supplies its durable receipt UUID as messageId and commits its
 * receipt in this transaction. A retry or racing delivery cannot duplicate it.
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
  const { message, organizationId, agentId, channelId, threadId } = input
  const created = await tx.message.create({
    data: { id: input.messageId, agentId, content: message.content, role: 'assistant', threadId,
      ...(message.onBehalfOfUserId ? { onBehalfOfUserId: message.onBehalfOfUserId } : {}),
      ...(input.metadata ? { metadata: input.metadata } : {}) },
    select: { id: true },
  })
  await insertMessageBasis(tx, { messageId: created.id, organizationId, basis: message.basis })
  await insertMessageDisclosureSources(tx, { messageId: created.id, organizationId, sources: message.privateSources })
  await enqueueQueueJob(tx, { topic: SCHEDULED_MESSAGE_PUBLISH_TOPIC,
    idempotencyKey: `scheduled-message:${created.id}`, payload: { messageId: created.id } })
  if (input.push === 'none') return
  const members = await tx.channelMember.findMany({ where: { channelId }, select: { userId: true } })
  if (members.length > 0) {
    await enqueueQueueJob(tx, { topic: 'push.dispatch', idempotencyKey: `push:${created.id}`,
      payload: { messageId: created.id, organizationId, channelId, threadId,
        recipientUserIds: members.map(member => member.userId),
        contentSnippet: message.basis.length ? '' : notificationPreview(message.content, 140),
        ...(message.basis.length ? { contentVisibility: 'generic' } : {}), mentionUserIds: [] },
    })
  }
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

/** Retryable, idempotent realtime publishing outbox; restricted messages carry no preview. */
export const publishScheduledMessage = async (
  prisma: PrismaClient, publisher: MessageEnvelopePublisher, messageId: string,
): Promise<void> => {
  const key = `scheduled-message:${messageId}`
  // A queue acknowledgement may be lost after the replay event committed.
  // Do not rebuild its immutable payload from a message somebody since edited.
  if (await prisma.realtimeEvent.findUnique({ where: { idempotencyKey: key }, select: { id: true } })) return
  const message = await prisma.message.findUnique({ where: { id: messageId },
    select: { id: true, content: true, role: true, agentId: true, threadId: true, deletedAt: true, createdAt: true,
      basisScopes: { select: { scopeId: true }, take: 1 },
      thread: { select: { channelId: true, channel: { select: { deletedAt: true } } } } },
  })
  if (!message || message.deletedAt || message.thread.channel.deletedAt) return
  await publishMessageEnvelope(publisher, [{ kind: 'channel', channelId: parseChannelId(message.thread.channelId) }], {
    channelId: message.thread.channelId, threadId: message.threadId,
    message: { id: message.id, content: message.content, role: message.role, agentId: message.agentId,
      restricted: message.basisScopes.length > 0 },
  }, { idempotencyKey: key, timestamp: message.createdAt.toISOString() })
}
