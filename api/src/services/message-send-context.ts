import type { Prisma } from '@prisma/client'
import type { prepareOriginalNotificationIntents, ReplyRootMetadata } from '@nessie/runtime'
import { claimMessageEmbeddingInTransaction } from '@nessie/db'
import type { AgentMention, AuthorizedActionContext, MessageEmbedOrigin } from '@nessie/schemas'
import type { ConversationTitleOrigin } from '@nessie/team-admin'
import type { MessageWithReactions } from './message-read-model.js'
import type { ChannelAgent } from './message-agent-mentions.js'

export type CreateThreadMessageResult =
  | {
      // The exact message this thread already holds for the caller's
      // idempotency key. A retried send lands here instead of creating a
      // second copy; the route replays the original response shape.
      kind: 'replayed'
      message: MessageWithReactions
    }
  | {
      kind: 'created'
      message: MessageWithReactions
      channelAgents: ChannelAgent[]
      /** Structurally involved agent cohorts, captured at the send boundary. */
      learningAgentIds?: string[]
      // Metadata queued and explicit unavailable recipients; neither means delivered.
      notificationPreparation: Awaited<ReturnType<typeof prepareOriginalNotificationIntents>>
      // Agents @mentioned in the message that are not members of the channel.
      // They are NOT dispatched; the client offers to invite them.
      pendingAgentInvites: { id: string; name: string }[]
      // Structured agent mentions retained from the validated message.
      agentMentions?: AgentMention[]
      // Set when the message is a reply: the root id plus its post-bookkeeping
      // metadata, so the route can publish `message.reply.meta` without a
      // re-read.
      replyRoot?: { rootMessageId: string; metadata: ReplyRootMetadata }
      // Slack-parity "Also send to #channel": the top-level copy of a reply.
      broadcastMessage?: MessageWithReactions
      // Set only when this message named its conversation (the first top-level
      // user message in an agent thread still carrying the default title), so
      // the client can show the new name without a re-read. Additive: absent on
      // every other send.
      conversationTitle?: string
    }
  | {
      kind: 'thread_not_found'
    }
  | {
      // rootMessageId did not reference a top-level message in this thread.
      kind: 'invalid_root'
    }
  | {
      // A mention was not an agent identity the sender may address here.
      // Never treat client-provided ids as an authority.
      kind: 'invalid_agent_mention'
    }

/**
 * Who a conversation's short title is made for: the person sending, with the
 * session identity a signed Ledger call needs. A send with no user session
 * behind it still names the conversation; the model is then asked only where
 * Ledger does not sign (`executeConversationTitleJob`).
 */
export const conversationTitleOrigin = (
  actorContext: AuthorizedActionContext | undefined,
): ConversationTitleOrigin | undefined => {
  const uoaIdentity = actorContext?.actionContext.uoaIdentity
  return actorContext && uoaIdentity && actorContext.actor.actorType === 'user'
    ? { userId: actorContext.actor.actorId, uoaIdentity }
    : undefined
}

/** The embedding claim a send makes, when the deployment embeds at all. */
export type MessageEmbeddingRequest = { model: string; origin?: MessageEmbedOrigin }

/**
 * A person's send claims its own embedding while their session exists. The
 * sweep that would otherwise claim it has no session, and a signing deployment
 * refuses an embed without the sender's UOA identity.
 */
export const messageEmbeddingForSender = (
  sharedModelClient: { embeddingModel: string } | null | undefined,
  actorContext: AuthorizedActionContext,
): MessageEmbeddingRequest | undefined => {
  if (!sharedModelClient) return undefined
  const uoaIdentity = actorContext.actionContext.uoaIdentity
  return {
    model: sharedModelClient.embeddingModel,
    ...(uoaIdentity && actorContext.actor.actorType === 'user'
      ? { origin: { userId: actorContext.actor.actorId, uoaIdentity } }
      : {}),
  }
}

export const claimSentMessageEmbedding = async (
  tx: Prisma.TransactionClient,
  embedding: MessageEmbeddingRequest | undefined,
  message: { content: string; id: string },
  organizationId: string,
): Promise<void> => {
  if (!embedding) return
  await claimMessageEmbeddingInTransaction(tx, {
    content: message.content,
    embeddingModel: embedding.model,
    id: message.id,
    organizationId,
    ...(embedding.origin ? { origin: embedding.origin } : {}),
  })
}
