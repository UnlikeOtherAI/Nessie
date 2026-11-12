import { randomUUID } from 'node:crypto'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { AgentModelTierConfig } from './agent-model-tier-admission.js'
import type { AgentModelReplacement } from '@nessie/schemas'
import { resolveSubscriptionModels, type SubscriptionSecretStore } from '@nessie/model-subscriptions'
import { resolveLiveEntitlements, resolveOriginalActorEntitlements } from '@nessie/runtime'
import { suspendStandingPoliciesForAgentChangeInTransaction } from '@nessie/executor-manage'
import { assertAgentFieldAuthority, type AgentEditActor } from './agent-edit-authority.js'
import { acquireAgentToolPolicyLock } from './agent-tool-policy-core.js'
import { assertAgentModelSelection, AgentModelSelectionError } from './agent-model-selection.js'

const stale = () => new AgentModelSelectionError('AGENT_MODEL_REPLACEMENT_STALE',
  'This agent or connected account has changed. Ask the agent again to choose a replacement.')

/** Network checks before the press transaction; the write and card claim commit together. */
export const prepareAgentModelReplacement = async (prisma: PrismaClient, input: {
  agentId: string; actor: AgentEditActor; binding: AgentModelReplacement; model: string
  requestId: string
  config: AgentModelTierConfig; subscriptionSecrets?: SubscriptionSecretStore | null
}): Promise<(tx: Prisma.TransactionClient) => Promise<void>> => {
  const { actor, binding } = input
  if (actor.userId !== binding.ownerUserId) throw stale()
  // Fetch current options without clearing provider-refusal restrictions. An
  // explicit account refresh, unlike this verification, may clear those.
  await resolveSubscriptionModels({ prisma, secretStore: input.subscriptionSecrets ?? null,
        sourceActor: actor.sourceActor }, {
    organizationId: actor.organizationId, subscriptionId: binding.subscriptionId,
    expectedOwnerUserId: actor.userId, expectedEpoch: binding.epoch, refreshMetadata: true,
  })
  await assertAgentModelSelection(prisma, {
    sourceActor: actor.sourceActor, config: input.config, subscriptionSecrets: input.subscriptionSecrets,
    actingUserId: actor.userId, ownerUserId: actor.userId, organizationId: actor.organizationId,
    model: input.model, provider: binding.provider, modelSubscriptionId: binding.subscriptionId,
  })
  const entitlements = actor.sourceActor ? await resolveOriginalActorEntitlements(prisma, actor.sourceActor)
    : await resolveLiveEntitlements(prisma, { organizationId: actor.organizationId, userId: actor.userId })
  return async (tx) => {
    await acquireAgentToolPolicyLock(tx, input.agentId)
    const agent = await tx.agent.findFirst({
      where: { id: input.agentId, organizationId: actor.organizationId, deletedAt: null },
    })
    if (!agent || agent.model !== binding.model || agent.provider !== binding.provider
      || agent.modelSubscriptionId !== binding.subscriptionId || agent.ownerUserId !== actor.userId) throw stale()
    await assertAgentFieldAuthority(tx, actor, agent, {}, entitlements)
    await tx.$queryRaw(Prisma.sql`SELECT id FROM model_subscriptions
      WHERE id = ${binding.subscriptionId}::uuid FOR UPDATE`)
    const subscription = await tx.modelSubscription.findFirst({ where: {
      id: binding.subscriptionId, organizationId: actor.organizationId, userId: actor.userId,
      credentialEpoch: binding.epoch, status: 'active',
    } })
    if (!subscription) throw stale()
    const restriction = await tx.modelSubscriptionModelRestriction.findUnique({ where: {
      subscriptionId_epoch_model: { subscriptionId: binding.subscriptionId, epoch: binding.epoch, model: input.model },
    } })
    if (restriction && restriction.contextWindowTokens === null) {
      throw new AgentModelSelectionError('AGENT_MODEL_SUBSCRIPTION_UNKNOWN_MODEL', restriction.reason)
    }
    const version = randomUUID()
    await tx.agent.update({ where: { id: agent.id }, data: { model: input.model, modelFundingVersion: version } })
    await tx.modelSubscriptionAgentGrant.updateMany({ where: {
      agentId: agent.id, organizationId: actor.organizationId, supplierUserId: actor.userId, scopeUserId: '',
    }, data: { model: input.model, version } })
    await writeAuditEntryInTransaction(tx, {
      organizationId: actor.organizationId, actorType: 'user', actorId: actor.userId,
      action: 'agent.updated', resourceType: 'agent', resourceId: agent.id, outcome: 'success',
      requestId: input.requestId, metadata: { model: input.model, previousModel: binding.model },
    })
    await suspendStandingPoliciesForAgentChangeInTransaction(tx, { actor: { userId: actor.userId }, agentId: agent.id })
  }
}
