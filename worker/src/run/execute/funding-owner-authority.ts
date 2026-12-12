import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import type { FundingOwnerAuthority } from '@nessie/model-subscriptions'
import { HumanAuthorityDeferredError } from '../human-authority.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * The personal plan owner's standing, proven by this run's own captured sign-in:
 * the requester's, or the configured authorizer's when the run is unattended.
 * Only the owner's own proof can stand for them, so a run somebody else
 * started carries no identity here and a UOA organisation denies it, as it
 * would any identity-less read. A local install answers from its membership.
 * An outage retries the run instead of refusing it.
 */
export const fundingOwnerAuthority = (
  deps: Pick<ExecutionDependencies, 'prisma' | 'humanAuthorityAdmission'>,
  context: Pick<RunContext, 'channel' | 'originalHumanActor'>,
  ownerUserId: string,
): FundingOwnerAuthority => async () => {
  const actor = context.originalHumanActor
  const configured = actor?.actionContext.authorizerOrigin
  const requester = actor?.actor.actorType === 'user' ? actor.actor.actorId : actor?.actionContext.effectiveUserId
  const identity = requester === ownerUserId ? actor?.actionContext.uoaIdentity
    : configured?.userId === ownerUserId ? configured.uoaIdentity : undefined
  const scope = { organizationId: context.channel.organizationId,
    teamId: context.channel.owningTeamId ?? context.channel.teamId, userId: ownerUserId,
    ...(identity ? { uoaIdentity: identity } : {}) }
  const decision = deps.humanAuthorityAdmission ? await deps.humanAuthorityAdmission(scope)
    : await resolveLiveEntitlementDecision(deps.prisma, scope)
  if (decision.status === 'unavailable') throw new HumanAuthorityDeferredError('unavailable')
  return decision
}
