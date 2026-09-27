import { MessageReactionEventSchema, type MessageReactionEvent } from '@nessie/schemas'
import type { MessageReaction } from '@prisma/client'

/** The committed row is the wire identity, including a PA's human principal. */
export const messageReactionEvent = (
  reaction: MessageReaction,
  operation: 'upsert' | 'remove',
): MessageReactionEvent => MessageReactionEventSchema.parse({
  messageId: reaction.messageId,
  agentId: reaction.agentId ?? undefined,
  userId: reaction.userId ?? undefined,
  onBehalfOfUserId: reaction.onBehalfOfUserId ?? undefined,
  emoji: reaction.emoji,
  mutation: { operation, reaction: { ...reaction, createdAt: reaction.createdAt.toISOString() } },
})
