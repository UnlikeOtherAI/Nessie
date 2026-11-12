import { resolveLiveEntitlementDecision, resolveOriginalActorEntitlements } from '@nessie/runtime'
import type { ModelSubscription } from '@prisma/client'
import { assertServerSubscriptionProvider } from './retirement.js'
import type { SubscriptionCoordinatorDeps } from './coordinator-context.js'
import { ModelSubscriptionError, SUBSCRIPTION_ERROR_CODES } from './types.js'

/** Never rebuild UOA authority from identity fields or retained local membership rows. */
export const assertSubscriptionOwner = async (
  deps: SubscriptionCoordinatorDeps, input: { organizationId: string; userId: string },
): Promise<void> => {
  const actor = deps.sourceActor
  if (actor && (actor.tenant.organizationId !== input.organizationId
    || (actor.actionContext.effectiveUserId ?? actor.actor.actorId) !== input.userId)) {
    throw inactive()
  }
  const decision = deps.ownerAuthority ? await deps.ownerAuthority()
    : actor?.actionContext.uoaIdentity ? await resolveOriginalActorEntitlements(deps.prisma, actor).then(entitlements =>
      entitlements.kind === 'denied' ? { status: 'denied' as const } : { status: 'allowed' as const, entitlements })
    : await resolveLiveEntitlementDecision(deps.prisma, input)
  if (decision.status !== 'allowed' || decision.entitlements.organizationId !== input.organizationId
    || decision.entitlements.userId !== input.userId) throw inactive()
  const teamId = actor?.tenant.teamId ?? actor?.actionContext.teamId
  if (teamId && decision.entitlements.kind === 'uoa' && !decision.entitlements.teamIds.includes(teamId)) {
    throw inactive()
  }
}

const inactive = () => new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.OWNER_INACTIVE,
  'The personal plan owner’s access to this team could not be confirmed.')

export const loadSpendableSubscription = async (
  deps: SubscriptionCoordinatorDeps,
  input: { subscriptionId: string; organizationId: string; expectedOwnerUserId?: string },
): Promise<ModelSubscription> => {
  const subscription = await deps.prisma.modelSubscription.findFirst({
    where: { id: input.subscriptionId, organizationId: input.organizationId },
  })
  if (!subscription || (input.expectedOwnerUserId !== undefined && subscription.userId !== input.expectedOwnerUserId)) {
    throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.NOT_FOUND, 'That personal subscription is no longer linked.')
  }
  assertServerSubscriptionProvider(subscription.provider)
  if (subscription.status !== 'active') throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.NOT_ACTIVE,
    subscription.status === 'needs_reauthorization'
      ? 'That personal subscription needs to be reconnected.' : 'That personal subscription is not active.')
  await assertSubscriptionOwner(deps, subscription)
  return subscription
}

export const listUserSubscriptions = async (
  deps: SubscriptionCoordinatorDeps, input: { organizationId: string; userId: string; activeOnly?: boolean },
): Promise<ModelSubscription[]> => {
  await assertSubscriptionOwner(deps, input)
  return deps.prisma.modelSubscription.findMany({
    orderBy: [{ provider: 'asc' }, { createdAt: 'asc' }],
    where: { organizationId: input.organizationId, userId: input.userId,
      ...(input.activeOnly === false ? {} : { status: 'active' }) },
  })
}
