import type { ModelSubscriptionAgentGrant, PrismaClient } from '@prisma/client'
import { localInferenceOwnerUserId } from '@nessie/schemas'
import { isModelPairSelectableAtScope, loadScopeDisabledModelPairs } from '@nessie/team-admin'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * The grant row this run answers to: an agent's agent-wide funding grant, or —
 * on a built-in, which is one shared row — the private choice of the one
 * person reading this conversation. A built-in with no sole reader has none.
 */
export const readRunModelGrant = async (
  deps: Pick<ExecutionDependencies, 'prisma'>,
  context: RunContext,
): Promise<ModelSubscriptionAgentGrant | null> => {
  const scopeUserId = context.agent.systemManaged ? context.soleReaderUserId : ''
  if (scopeUserId == null) return null
  return deps.prisma.modelSubscriptionAgentGrant.findUnique({ where: { organizationId_agentId_scopeUserId: {
    organizationId: context.channel.organizationId, agentId: context.agent.id, scopeUserId,
  } } })
}

/**
 * Put a built-in's private model choice on this run's agent, in place, before
 * any lane is resolved: a personal plan, a model on the person's own computer,
 * or a Ledger model. A Ledger choice is the organisation's spend, so it holds
 * only while this run's team still allows it; otherwise the shared route
 * answers, as it does for somebody who never chose. Idempotent, because the
 * local and subscription lanes both resolve through it.
 */
export const applyPrivateBuiltInModelChoice = async (
  deps: Pick<ExecutionDependencies, 'prisma'>,
  context: RunContext,
  grant: ModelSubscriptionAgentGrant | null,
): Promise<void> => {
  if (!context.agent.systemManaged || !grant || context.run.outcomeModelProvider) return
  // TODO(model-tiers: worker tranche): a private tier choice names no model
  // yet; until the run resolves it through the plan, the shared route answers.
  if (!grant.provider || !grant.model) return
  const ledgerChoice = !grant.subscriptionId && !grant.localInferenceBindingId
  if (ledgerChoice && !isModelPairSelectableAtScope(
    await loadScopeDisabledModelPairs(deps.prisma, context.channel.organizationId,
      context.channel.owningTeamId ?? null),
    grant.provider, grant.model,
  )) return
  context.agent.provider = grant.provider
  context.agent.model = grant.model
  context.agent.modelSubscriptionId = grant.subscriptionId
  context.agent.localInferenceBindingId = grant.localInferenceBindingId
}

/** The same, reading the grant only for a built-in: any other agent's lane is its own row. */
export const overlayPrivateBuiltInModelChoice = async (
  deps: Pick<ExecutionDependencies, 'prisma'>,
  context: RunContext,
): Promise<void> => {
  if (!context.agent.systemManaged) return
  await applyPrivateBuiltInModelChoice(deps, context, await readRunModelGrant(deps, context))
}

/** Whose computer this run's local lane may use, and whose private binding it is. */
export const runLocalInferenceScope = (context: RunContext): { ownerUserId: string | null; scopeUserId: string } => {
  const scopeUserId = context.agent.systemManaged ? context.soleReaderUserId ?? '' : ''
  return { ownerUserId: localInferenceOwnerUserId(context.agent, scopeUserId), scopeUserId }
}

/**
 * Whether this agent answers `readerUserId` on a model on somebody's own
 * computer: its own pin or, on a built-in, that person's private choice. Work
 * around such a conversation never goes to a cloud model — the conversation is
 * meant to keep its admitted source and funding. Personal ChatGPT still processes
 * at OpenAI; optional deployment decoration must not spend a different source.
 */
export const agentAnswersOnLocalModel = async (
  prisma: Pick<PrismaClient, 'modelSubscriptionAgentGrant'>,
  input: {
    agent: { id: string; localInferenceBindingId: string | null; provider: string | null; systemManaged: boolean }
    organizationId: string
    readerUserId: string | null
  },
): Promise<boolean> => {
  const { agent } = input
  if (agent.provider === 'local/ollama' || agent.provider === 'executor/chatgpt'
    || agent.localInferenceBindingId) return true
  if (!agent.systemManaged || !input.readerUserId) return false
  const grant = await prisma.modelSubscriptionAgentGrant.findUnique({
    select: { localInferenceBindingId: true },
    where: { organizationId_agentId_scopeUserId: {
      organizationId: input.organizationId, agentId: agent.id, scopeUserId: input.readerUserId,
    } },
  })
  return Boolean(grant?.localInferenceBindingId)
}
