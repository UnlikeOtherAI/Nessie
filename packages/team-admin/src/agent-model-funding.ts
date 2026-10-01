import { randomUUID } from 'node:crypto'
import { suspendStandingPoliciesForAgentChangeInTransaction } from '@nessie/executor-manage'
import { acquireAgentToolPolicyLock } from './agent-tool-policy-core.js'
import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import { currentTeamAuthority, resolveLiveEntitlementDecision } from '@nessie/runtime'
import type { SubscriptionSecretStore } from '@nessie/model-subscriptions'
import { buildAgentEntitlementWhere } from './agent-list.js'
import { assertAgentModelSelection, AgentModelSelectionError } from './agent-model-selection.js'

/** Funding is separate from permission to edit an agent's instructions, tools or data. */
export const assignAgentModelFunding = async (prisma: PrismaClient, input: {
  actor: AuthorizedActionContext
  agentId: string
  expectedVersion: string | null
  selection: { subscriptionId: string; provider: string; model: string } | null
  config: Pick<ModelConfig, 'apiKey' | 'baseUrl'>
  subscriptionSecrets?: SubscriptionSecretStore | null
}) => {
  const organizationId = input.actor.tenant.organizationId
  const supplierUserId = input.actor.actor.actorId
  const refused = (message: string) => new AgentModelSelectionError('AGENT_MODEL_FUNDING_REFUSED', message)
  if (input.actor.actor.actorType !== 'user') throw refused('A person must authorize their own AI connection.')
  const live = await resolveLiveEntitlementDecision(prisma, {
    organizationId, userId: supplierUserId, uoaIdentity: input.actor.actionContext.uoaIdentity,
  })
  if (live.status !== 'allowed') throw refused('Your current membership could not be verified.')
  if (input.selection) await assertAgentModelSelection(prisma, {
    ...input.selection, modelSubscriptionId: input.selection.subscriptionId,
    organizationId, actingUserId: supplierUserId, ownerUserId: supplierUserId,
    config: input.config, subscriptionSecrets: input.subscriptionSecrets,
  })
  return prisma.$transaction(async (tx) => {
    await acquireAgentToolPolicyLock(tx, input.agentId)
    // The agent row serializes first assignment and supplier replacement, even when no grant exists yet.
    await tx.$queryRaw`SELECT id FROM agents WHERE id = ${input.agentId}::uuid FOR UPDATE`
    const agent = await tx.agent.findFirst({ where: { id: input.agentId, deletedAt: null,
      OR: [{ organizationId }, { organizationId: null, systemManaged: true }] } })
    if (!agent || (agent.visibility === 'private' && agent.ownerUserId !== supplierUserId && !agent.systemManaged)) {
      throw refused('That agent is not available for this assignment.')
    }
    const localMembership = live.entitlements.kind === 'local' ? await tx.organizationMember.findFirst({
      where: { organizationId, userId: supplierUserId, deactivatedAt: null }, select: { role: true },
    }) : null
    const entitlements = live.entitlements
    const admin = entitlements.kind === 'uoa'
      ? isAdminRole(entitlements.organizationRole)
      : ['admin', 'owner'].includes(localMembership?.role ?? '')
    if (!agent.systemManaged && !await tx.agent.findFirst({ where: {
      ...buildAgentEntitlementWhere({ organizationId, userId: supplierUserId, includeUnbound: admin }), id: agent.id,
    }, select: { id: true } })) throw refused('That agent is not available for this assignment.')
    if (!agent.systemManaged && agent.teamId && entitlements.kind === 'uoa'
      && !admin && !entitlements.teamIds.includes(agent.teamId)) throw refused('You no longer belong to this team.')
    const scopeUserId = agent.systemManaged ? supplierUserId : ''
    // A grant funds one agent from one personal subscription inside one real
    // Team: the key's team is the agent's own or, for a Team-private home of a
    // built-in agent, the admitted scope's. The owner trigger stamps the same
    // scope team on insert, so the two may never disagree.
    const scopeTeamId = currentTeamAuthority()?.scope.teamId ?? null
    const teamId = agent.teamId ?? scopeTeamId
    if (!teamId || (scopeTeamId && teamId !== scopeTeamId)) {
      throw refused('A personal model assignment belongs to one real team. Switch to that team first.')
    }
    const key = { organizationId, teamId, agentId: agent.id, scopeUserId }
    const previous = await tx.modelSubscriptionAgentGrant.findUnique({
      where: { organizationId_teamId_agentId_scopeUserId: key },
    })
    if ((previous?.version ?? null) !== input.expectedVersion) throw refused('The model assignment changed. Reload and try again.')
    if (previous && previous.supplierUserId !== supplierUserId && !input.selection) {
      throw refused('Only its supplier can revoke this connection. Replace it with your own connection instead.')
    }
    const version = randomUUID()
    if (!input.selection) {
      if (previous) await tx.modelSubscriptionAgentGrant.delete({ where: { id: previous.id } })
      // Keep the personal provider namespace: a revoked purse must never silently spend Ledger credits.
      if (!agent.systemManaged) await tx.agent.update({ where: { id: agent.id }, data: {
        modelSubscriptionId: null, modelFundingVersion: version,
      } })
      if (!agent.systemManaged) await suspendStandingPoliciesForAgentChangeInTransaction(tx, {
        actor: { userId: supplierUserId }, agentId: agent.id,
      })
      return
    }
    const subscription = await tx.modelSubscription.findFirst({ where: {
      id: input.selection.subscriptionId, organizationId, userId: supplierUserId, status: 'active',
    } })
    if (!subscription) throw refused('Your connection is no longer available.')
    const data = { ...key, subscriptionId: subscription.id, supplierUserId,
      provider: input.selection.provider, model: input.selection.model, version }
    await tx.modelSubscriptionAgentGrant.upsert({
      where: { organizationId_teamId_agentId_scopeUserId: key }, create: data, update: data,
    })
    if (!agent.systemManaged) await tx.agent.update({ where: { id: agent.id }, data: {
      modelSubscriptionId: subscription.id, provider: input.selection.provider,
      model: input.selection.model, localInferenceBindingId: null, modelFundingVersion: version,
    } })
    if (!agent.systemManaged) await suspendStandingPoliciesForAgentChangeInTransaction(tx, {
      actor: { userId: supplierUserId }, agentId: agent.id,
    })
  })
}
