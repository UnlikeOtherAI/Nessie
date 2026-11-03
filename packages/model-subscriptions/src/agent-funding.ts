import type { PrismaClient } from '@prisma/client'
import type { LiveEntitlements } from '@nessie/runtime'
import { ModelSubscriptionError, SUBSCRIPTION_ERROR_CODES } from './types.js'

export type AgentFundingPin = {
  agentId: string
  version: string
  privateUserId: string | null
  provider: string
  model: string
}

/**
 * The connection owner's live standing in the run's team. The caller proves it
 * from the run's own captured sign-in: in a UOA organisation an identity-less
 * read is always a denial, so this check cannot rebuild one itself.
 */
export type FundingOwnerAuthority = () => Promise<
  | { status: 'allowed'; entitlements: Exclude<LiveEntitlements, { kind: 'denied' }> }
  | { status: 'denied' | 'unavailable' }>

export const FUNDING_OWNER_ACCESS_UNCONFIRMED =
  'The personal plan owner’s access to this team could not be confirmed.'

/** A grant names an agent, model and recipient scope; it never shares an account catalogue. */
export const assertAgentModelFunding = async (
  prisma: PrismaClient,
  input: { organizationId: string; subscriptionId: string; ownerUserId: string; pin: AgentFundingPin
    ownerAuthority: FundingOwnerAuthority },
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
  const grant = await prisma.modelSubscriptionAgentGrant.findUnique({
    where: { organizationId_agentId_scopeUserId: {
      organizationId: input.organizationId, agentId: input.pin.agentId, scopeUserId,
    } },
  })
  if (!grant || grant.version !== input.pin.version || grant.subscriptionId !== input.subscriptionId
    || grant.supplierUserId !== input.ownerUserId || grant.model !== input.pin.model
    || grant.provider !== input.pin.provider) throw refuse()
  if (!agent.systemManaged && (input.pin.privateUserId || agent.modelFundingVersion !== input.pin.version
    || agent.modelSubscriptionId !== input.subscriptionId || agent.model !== input.pin.model
    || agent.provider !== input.pin.provider
    || (agent.visibility === 'private' && agent.ownerUserId !== input.ownerUserId))) throw refuse()

  const decision = await input.ownerAuthority()
  if (decision.status !== 'allowed') {
    throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.OWNER_INACTIVE, FUNDING_OWNER_ACCESS_UNCONFIRMED)
  }
  if (decision.entitlements.userId !== input.ownerUserId
    || decision.entitlements.organizationId !== input.organizationId) throw refuse()
  const entitlement = decision.entitlements
  if (!agent.systemManaged && agent.teamId && entitlement.kind === 'uoa'
    && !['owner', 'admin'].includes(entitlement.organizationRole)
    && !entitlement.teamIds.includes(agent.teamId)) throw refuse()
}
