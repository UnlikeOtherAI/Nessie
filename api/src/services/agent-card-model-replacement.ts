import { AgentModelReplacementSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { ModelSubscriptionError } from '@nessie/model-subscriptions'
import { AgentEditAuthorityError, AgentModelSelectionError, prepareAgentModelReplacement } from '@nessie/team-admin'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import type { SubscriptionSecretStore } from '@nessie/model-subscriptions'
import type { LoadedAgentCard } from './agent-cards.js'

export class ModelReplacementAnswerError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

export const prepareModelReplacementAnswer = async (
  deps: { prisma: PrismaClient; subscriptionSecrets?: SubscriptionSecretStore | null; config?: NessieConfig },
  input: { card: LoadedAgentCard; actionKey: string; values: Record<string, unknown>;
    actorContext: AuthorizedActionContext },
): Promise<((tx: Prisma.TransactionClient) => Promise<void>) | null> => {
  if (!input.card.modelReplacement) return null
  const binding = AgentModelReplacementSchema.safeParse(input.card.modelReplacement)
  if (!binding.success || input.actionKey !== 'replace' || typeof input.values.model !== 'string' || !deps.config) {
    throw new ModelReplacementAnswerError('AGENT_MODEL_REPLACEMENT_STALE', 'This model choice can no longer be saved. Ask the agent again.')
  }
  try {
    return await prepareAgentModelReplacement(deps.prisma, {
      actor: { userId: input.actorContext.actor.actorId, organizationId: input.card.organizationId,
        uoaIdentity: input.actorContext.actionContext.uoaIdentity },
      agentId: input.card.agentId, binding: binding.data, model: input.values.model,
      requestId: input.actorContext.actionContext.requestId,
      config: deps.config.model, subscriptionSecrets: deps.subscriptionSecrets,
    })
  } catch (error) {
    if (error instanceof AgentModelSelectionError || error instanceof ModelSubscriptionError
      || error instanceof AgentEditAuthorityError) {
      throw new ModelReplacementAnswerError(error.code, error.message)
    }
    throw error
  }
}
