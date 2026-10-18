import type { PrismaClient } from '@prisma/client'
import { attributionFromActorContext, getQueryEmbedding, searchAgentMailboxMessages, type ModelClient } from '@nessie/runtime'
import { redactDetectedSecrets, type AuthorizedActionContext } from '@nessie/schemas'

export const searchMailboxMessages = async (
  prisma: PrismaClient, model: ModelClient | null,
  input: { mailboxId: string; query: string; actor: AuthorizedActionContext },
) => {
  const results = await searchAgentMailboxMessages(prisma, {
    mailboxId: input.mailboxId, query: input.query,
    viewer: { organizationId: input.actor.tenant.organizationId, teamId: input.actor.tenant.teamId ?? null,
      userId: input.actor.actor.actorId, uoaIdentity: input.actor.actionContext.uoaIdentity },
    embeddingModel: model?.embeddingModel,
    queryEmbedding: input.query.trim() ? await getQueryEmbedding(
      model, redactDetectedSecrets(input.query.slice(0, 500)),
      attributionFromActorContext(input.actor, { systemComponent: 'agent-email.search' })) : null,
  }, { actorContext: input.actor })
  return results.map((row) => ({ messageId: row.messageId, conversationId: row.conversationId,
    subject: row.subject, snippet: row.snippet, occurredAt: row.occurredAt, score: row.score }))
}
