import type { ModelSubscriptionAgentGrant } from '@prisma/client'
import { localInferenceOwnerUserId } from '@nessie/schemas'
import { isModelPairSelectableAtScope, loadScopeDisabledModelPairs } from '@nessie/team-admin'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * The grant row this run answers to: an agent's agent-wide funding grant, or —
 * on a built-in, which is one shared row — the private choice of the one
 * person reading this conversation. A built-in with no sole reader has none.
 */
export const readRunModelGrant = async (
  deps: ExecutionDependencies,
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
  deps: ExecutionDependencies,
  context: RunContext,
  grant: ModelSubscriptionAgentGrant | null,
): Promise<void> => {
  if (!context.agent.systemManaged || !grant || context.run.outcomeModelProvider) return
  const ledgerChoice = grant.subscriptionId === null && grant.localInferenceBindingId === null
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
  deps: ExecutionDependencies,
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
