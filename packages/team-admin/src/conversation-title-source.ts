import type { Prisma } from '@prisma/client'
import { isPersonalInferenceBuiltin, type ConversationTitleJobPayload } from '@nessie/schemas'

/** Omission evidence for one send only; this projection authorizes no run or personal provider call. */
export const captureConversationTitleSource = async (tx: Prisma.TransactionClient, input: {
  agentId: string; organizationId: string; requestingUserId?: string
}): Promise<NonNullable<ConversationTitleJobPayload['sourceAtSend']>> => {
  if (!input.requestingUserId) return 'unknown'
  // Serialize capture with custom Save. A personal choice cannot disappear between this read and the send commit.
  await tx.$queryRaw`SELECT id FROM agents WHERE id = ${input.agentId}::uuid FOR SHARE`
  const agent = await tx.agent.findFirst({ where: { id: input.agentId,
    OR: [{ organizationId: input.organizationId }, { organizationId: null }] },
    select: { provider: true, localInferenceBindingId: true, systemManaged: true, agentKind: true, systemSlug: true } })
  if (!agent) return 'unknown'
  if (agent.provider === 'executor/chatgpt' || agent.provider === 'local/ollama' || agent.localInferenceBindingId) {
    return 'omit'
  }
  if (!isPersonalInferenceBuiltin(agent)) return 'deployment'
  // A nonexistent owner overlay has no row that can fence a concurrent first Save: defer optional decoration.
  await tx.$queryRaw`SELECT id FROM model_subscription_agent_grants
    WHERE organization_id = ${input.organizationId}::uuid AND agent_id = ${input.agentId}::uuid
      AND scope_user_id = ${input.requestingUserId} FOR SHARE`
  const grant = await tx.modelSubscriptionAgentGrant.findUnique({ where: { organizationId_agentId_scopeUserId: {
    organizationId: input.organizationId, agentId: input.agentId, scopeUserId: input.requestingUserId,
  } }, select: { provider: true, localInferenceBindingId: true } })
  if (!grant || (!grant.provider && !grant.localInferenceBindingId)) return 'unknown'
  return grant.provider === 'executor/chatgpt' || grant.provider === 'local/ollama' || grant.localInferenceBindingId
    ? 'omit' : 'deployment'
}
