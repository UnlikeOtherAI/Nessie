import type { PrismaClient, Prisma } from '@prisma/client'
import { isModelPairSelectableAtScope, loadScopeDisabledModelPairs } from './inference-model-availability.js'

/** Executor transport cannot disguise the actual OpenAI cloud recipient/hosting policy. */
export const personalInferenceCloudPolicyAllows = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { organizationId: string; teamId: string; modelName: string; providerModelId: string },
): Promise<boolean> => {
  const policy = await loadScopeDisabledModelPairs(prisma, input.organizationId, input.teamId)
  return isModelPairSelectableAtScope(policy, 'openai', input.providerModelId)
    && isModelPairSelectableAtScope(policy, 'executor/chatgpt', input.modelName)
}
