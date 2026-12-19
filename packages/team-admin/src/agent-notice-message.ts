import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  applyReplyBookkeeping, followReplyThread, insertMessageBasis, insertMessageDisclosureSources, notificationPreview,
  type BasisScopeRow, type MessagePrivateConversationSource,
} from '@nessie/runtime'

/** The worker's realtime outbox for these messages (`publishScheduledMessage`). */
export const SCHEDULED_MESSAGE_PUBLISH_TOPIC = 'scheduled-message.publish'

export type AgentNoticeMessageInput = {
  /** The caller's durable receipt id: a retry or a racing writer collides on it instead of posting twice. */
  messageId: string
  agentId: string
  channelId: string
  threadId: string
  organizationId: string
  content: string
  onBehalfOfUserId?: string
  basis: readonly BasisScopeRow[]
  privateSources: readonly MessagePrivateConversationSource[]
  metadata?: Prisma.InputJsonObject
  /**
   * A reply under this top-level message of the same thread, with the root's
   * reply bookkeeping and the room's people following it, as any reply.
   */
  rootMessageId?: string
  /** Quiet in-app delivery must never wake a sleeping recipient. Defaults to normal. */
  push?: 'none' | 'normal'
}

/**
 * Commit an already-authorized message the agent says without a run — a
 * scheduled message, a notice, a ticket work card or its news — with its
 * disclosure stamp and its realtime and push outboxes, in the caller's
 * transaction. Code writes the words, never the model.
 */
export const persistAgentNoticeMessage = async (
  tx: Prisma.TransactionClient,
  input: AgentNoticeMessageInput,
): Promise<void> => {
  const { organizationId, agentId, channelId, threadId } = input
  const created = await tx.message.create({
    data: { id: input.messageId, agentId, content: input.content, role: 'assistant', threadId,
      ...(input.onBehalfOfUserId ? { onBehalfOfUserId: input.onBehalfOfUserId } : {}),
      ...(input.rootMessageId ? { rootMessageId: input.rootMessageId } : {}),
      ...(input.metadata ? { metadata: input.metadata } : {}) },
    select: { id: true, createdAt: true },
  })
  await insertMessageBasis(tx, { messageId: created.id, organizationId, basis: input.basis })
  await insertMessageDisclosureSources(tx, { messageId: created.id, organizationId, sources: input.privateSources })
  const members = await tx.channelMember.findMany({ where: { channelId }, select: { userId: true } })
  if (input.rootMessageId) {
    await applyReplyBookkeeping(tx, { rootMessageId: input.rootMessageId, replyCreatedAt: created.createdAt,
      authorId: null })
    // The room's people follow the exchange, as a reply they took part in would make them.
    await followReplyThread(tx, { rootMessageId: input.rootMessageId, userIds: members.map(member => member.userId) })
  }
  await enqueueQueueJob(tx, { topic: SCHEDULED_MESSAGE_PUBLISH_TOPIC,
    idempotencyKey: `scheduled-message:${created.id}`, payload: { messageId: created.id } })
  if (input.push === 'none' || members.length === 0) return
  const restricted = input.basis.length > 0
  await enqueueQueueJob(tx, { topic: 'push.dispatch', idempotencyKey: `push:${created.id}`,
    payload: { messageId: created.id, organizationId, channelId, threadId,
      recipientUserIds: members.map(member => member.userId),
      contentSnippet: restricted ? '' : notificationPreview(input.content, 140),
      ...(restricted ? { contentVisibility: 'generic' } : {}), mentionUserIds: [],
      ...(input.rootMessageId ? { rootMessageId: input.rootMessageId } : {}) },
  })
}
