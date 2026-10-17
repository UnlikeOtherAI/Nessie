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

/** The occurrence receipt, exact message and publishing outbox commit together. */
export const deliverScheduledMessage = async (
  tx: Prisma.TransactionClient,
  input: {
    trigger: { id: string; agentId: string; targetChannelId: string; targetThreadId: string }
    deliveryId: string
    organizationId: string
    message: ScheduledMessage
  },
): Promise<void> => {
  const { trigger, message, organizationId } = input
  const created = await tx.message.create({
    data: { id: input.deliveryId,
      ...(message.onBehalfOfUserId ? { onBehalfOfUserId: message.onBehalfOfUserId } : {}), agentId: trigger.agentId, content: message.content, role: 'assistant',
      threadId: trigger.targetThreadId, metadata: { scheduledTriggerId: trigger.id } },
    select: { id: true },
  })
  await insertMessageBasis(tx, { messageId: created.id, organizationId, basis: message.basis })
  await insertMessageDisclosureSources(tx, { messageId: created.id, organizationId, sources: message.privateSources })
  await enqueueQueueJob(tx, { topic: SCHEDULED_MESSAGE_PUBLISH_TOPIC,
    idempotencyKey: `scheduled-message:${created.id}`, payload: { messageId: created.id } })
  const members = await tx.channelMember.findMany({
    where: { channelId: trigger.targetChannelId }, select: { userId: true },
  })
  if (members.length > 0) {
    await enqueueQueueJob(tx, { topic: 'push.dispatch', idempotencyKey: `push:${created.id}`,
      payload: { messageId: created.id, organizationId, channelId: trigger.targetChannelId,
        threadId: trigger.targetThreadId, recipientUserIds: members.map(member => member.userId),
        contentSnippet: message.basis.length ? '' : notificationPreview(message.content, 140),
        ...(message.basis.length ? { contentVisibility: 'generic' } : {}), mentionUserIds: [] },
    })
  }
  await tx.agentTriggerDelivery.update({ where: { id: input.deliveryId },
    data: { status: 'delivered', deliveredAt: new Date(), result: { messageId: created.id } } })
  await tx.agentTrigger.update({ where: { id: trigger.id }, data: { lastFiredAt: new Date() } })
}

/** Retryable, idempotent realtime publishing outbox; private channels carry no preview. */
export const publishScheduledMessage = async (
  prisma: PrismaClient, publisher: MessageEnvelopePublisher, messageId: string,
): Promise<void> => {
  const message = await prisma.message.findUnique({ where: { id: messageId },
    select: { id: true, content: true, role: true, agentId: true, threadId: true, deletedAt: true,
      basisScopes: { select: { scopeId: true }, take: 1 },
      thread: { select: { channelId: true, channel: { select: { deletedAt: true } } } } },
  })
  if (!message || message.deletedAt || message.thread.channel.deletedAt) return
  await publishMessageEnvelope(publisher, [{ kind: 'channel', channelId: parseChannelId(message.thread.channelId) }], {
    channelId: message.thread.channelId, threadId: message.threadId,
    message: { id: message.id, content: message.content, role: message.role, agentId: message.agentId,
      restricted: message.basisScopes.length > 0 },
  }, { idempotencyKey: `scheduled-message:${message.id}` })
}
