import type { Prisma } from '@prisma/client'
import { admitMessageEmbeddingSourceInTransaction, claimMessageEmbeddingInTransaction } from '@nessie/db'
import type { AuthorizedActionContext, MessageEmbedOrigin } from '@nessie/schemas'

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
  if (!await admitMessageEmbeddingSourceInTransaction(tx, { id: message.id, organizationId })) return
  if (!embedding) return
  await claimMessageEmbeddingInTransaction(tx, {
    content: message.content,
    embeddingModel: embedding.model,
    id: message.id,
    organizationId,
    ...(embedding.origin ? { origin: embedding.origin } : {}),
  })
}
