import type { PrismaClient } from '@prisma/client'
import {
  attributionFromActorContext, canReadAgentMailbox, getQueryEmbedding, searchAgentMailboxes, type ModelClient,
} from '@nessie/runtime'
import { redactDetectedSecrets, type AuthorizedActionContext } from '@nessie/schemas'

/** The mailbox page's search: the shared search over this one admitted mailbox. */
export const searchMailboxMessages = async (
  prisma: PrismaClient, model: ModelClient | null,
  input: { mailboxId: string; query: string; actor: AuthorizedActionContext },
) => {
  const viewer = { organizationId: input.actor.tenant.organizationId, teamId: input.actor.tenant.teamId ?? null,
    userId: input.actor.actor.actorId, uoaIdentity: input.actor.actionContext.uoaIdentity }
  if (!viewer.teamId) return []
  const hits = await searchAgentMailboxes(prisma, {
    viewer: { ...viewer, teamId: viewer.teamId },
    reach: { readableMailboxIds: async () => await canReadAgentMailbox(prisma, { ...viewer,
      mailboxId: input.mailboxId }, { actorContext: input.actor }) ? [input.mailboxId] : [] },
    query: input.query,
    limit: 30,
    embedQuery: (text) => getQueryEmbedding(model, redactDetectedSecrets(text),
      attributionFromActorContext(input.actor, { systemComponent: 'agent-email.search' })),
    embeddingModel: model?.embeddingModel ?? null,
  })
  return hits.map(({ card, passage, basis }) => ({ messageId: card.ref.id, conversationId: basis.conversationId,
    subject: card.title, snippet: passage?.text ?? '', occurredAt: card.updatedAt ?? '' }))
}
