import { loadConfig } from '@nessie/config'
import type { PrismaClient } from '@prisma/client'
import { recordInferenceUsage, type LedgerIdentityService, type CompleteLedgerAttribution,
  type ProviderMessage } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { InvocationRecord } from '@deep/agent'
import { runInferenceGraph } from './inference.js'
import { createProviderRequestHeadersResolver } from './inference-identity.js'
import { resolveUtilityModel } from './execute/utility-model.js'

const modelConfig = loadConfig().model
type ExtractionModel = {
  model: string | null
  provider: string | null
}

export type MemoryInferenceDeps = {
  ledgerIdentity?: LedgerIdentityService | null
  prisma: PrismaClient
  recordUsage?: typeof recordInferenceUsage
  resolveUtility?: typeof resolveUtilityModel
  runInference?: typeof runInferenceGraph
}

const loadExtractionModel = async (
  deps: MemoryInferenceDeps,
  organizationId: string,
): Promise<ExtractionModel> => {
  // All memory work is deployment-billed, including memory derived from a run
  // that used a personal subscription. Resolve the utility model against the
  // deployment route; mutable agent selection and the source run's personal
  // pin never participate in this call.
  const fallback = {
    model: modelConfig.modelName ?? null,
    provider: modelConfig.serviceId ?? modelConfig.provider,
  }
  const utilityProvider = fallback.provider
  const utility = await (deps.resolveUtility ?? resolveUtilityModel)(deps.prisma, {
    organizationId,
    providerKey: utilityProvider,
  })
  return utility ?? fallback
}

export const createMemoryUtilityInference = (
  deps: MemoryInferenceDeps,
  input: { attribution: CompleteLedgerAttribution; actorContext: AuthorizedActionContext },
) => async (request: { messages: ProviderMessage[]; maxOutputTokens: number }) => {
  const target = await loadExtractionModel(deps, input.attribution.organizationId)
  const result = await (deps.runInference ?? runInferenceGraph)(deps.prisma, {
    actorContext: input.actorContext,
    agent: {
      id: input.attribution.agentId,
      model: target.model,
      provider: target.provider,
      routingProfileId: null,
    },
    baseMessages: request.messages,
    maxOutputTokensOverride: request.maxOutputTokens,
    modelConfig,
    organizationId: input.attribution.organizationId,
    reasoningEffort: 'low',
    requestHeadersForProvider: createProviderRequestHeadersResolver({
      attribution: input.attribution,
      ledgerIdentity: deps.ledgerIdentity,
    }),
  })

  // Meter the provider result before parsing it. A malformed response is still
  // real spend and the queue retry may make a later, separately-metered call.
  await (deps.recordUsage ?? recordInferenceUsage)(deps.prisma, {
    attribution: input.attribution,
    invocations: result.invocations,
  })
  if (result.status !== 'completed' || typeof result.finalAnswer !== 'string') {
    throw new Error('Memory utility inference did not complete')
  }
  const invocations: InvocationRecord[] = result.invocations.map((invocation) => ({
    ...invocation,
    operationType: invocation.operationType === 'chat' || invocation.operationType === 'completion'
      || invocation.operationType === 'embedding' ? invocation.operationType : 'other',
  }))
  return { outputText: result.finalAnswer, invocations }
}
