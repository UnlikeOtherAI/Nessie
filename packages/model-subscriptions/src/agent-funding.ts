import type { PrismaClient } from '@prisma/client'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { isAdminRole } from '@nessie/schemas'
import { ModelSubscriptionError, SUBSCRIPTION_ERROR_CODES } from './types.js'

export type AgentFundingPin = {
  agentId: string
  version: string
  privateUserId: string | null
  provider: string
  model: string
}

/** A grant names an agent, model and recipient scope; it never shares an account catalogue. */
export const assertAgentModelFunding = async (
  prisma: PrismaClient,
  input: { organizationId: string; subscriptionId: string; ownerUserId: string; pin: AgentFundingPin },
): Promise<void> => {
  const refuse = () => new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.NOT_ACTIVE,
    'This agent’s personal model assignment changed or was revoked. Start a new run after choosing its model.')
  const agent = await prisma.agent.findFirst({
    where: { id: input.pin.agentId, deletedAt: null,
      OR: [{ organizationId: input.organizationId }, { organizationId: null, systemManaged: true }] },
    select: { systemManaged: true, teamId: true, visibility: true, ownerUserId: true,
      modelFundingVersion: true, modelSubscriptionId: true, provider: true, model: true },
  })
  if (!agent) throw refuse()
  const scopeUserId = agent.systemManaged ? input.pin.privateUserId : ''
  if (scopeUserId == null || (agent.systemManaged && scopeUserId !== input.ownerUserId)) throw refuse()
  // The admitted row-level scope pins the one visible Team, so within it
  // (organizationId, agentId, scopeUserId) names at most one active grant.
  const grant = await prisma.modelSubscriptionAgentGrant.findFirst({
    where: { organizationId: input.organizationId, agentId: input.pin.agentId, scopeUserId },
  })
  if (!grant || grant.version !== input.pin.version || grant.subscriptionId !== input.subscriptionId
    || grant.supplierUserId !== input.ownerUserId || grant.model !== input.pin.model
    || grant.provider !== input.pin.provider) throw refuse()
  if (!agent.systemManaged && (input.pin.privateUserId || agent.modelFundingVersion !== input.pin.version
    || agent.modelSubscriptionId !== input.subscriptionId || agent.model !== input.pin.model
    || agent.provider !== input.pin.provider
    || (agent.visibility === 'private' && agent.ownerUserId !== input.ownerUserId))) throw refuse()

  const decision = await resolveLiveEntitlementDecision(prisma, {
    organizationId: input.organizationId, userId: input.ownerUserId, allowStoredIdentity: true,
  })
  if (decision.status !== 'allowed') throw refuse()
  const entitlement = decision.entitlements
  if (!agent.systemManaged && agent.teamId && entitlement.kind === 'uoa'
    && !isAdminRole(entitlement.organizationRole)
    && !entitlement.teamIds.includes(agent.teamId)) throw refuse()
}
