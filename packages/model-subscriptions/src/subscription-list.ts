import type { ModelSubscription } from '@prisma/client'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { ModelSubscriptionError, SUBSCRIPTION_ERROR_CODES } from './types.js'
import type { SubscriptionCoordinatorDeps } from './coordinator.js'
/**
 * Every subscription a person may currently select, newest account first.
 * Deactivated members get nothing — the same liveness re-derivation the spend
 * path performs.
 */
export const listUserSubscriptions = async (
  deps: SubscriptionCoordinatorDeps,
  input: { organizationId: string; userId: string; activeOnly?: boolean; uoaIdentity?: UoaSessionIdentity;
    allowStoredIdentity?: boolean },
): Promise<ModelSubscription[]> => {
  const decision = await resolveLiveEntitlementDecision(deps.prisma, {
    organizationId: input.organizationId, userId: input.userId,
    ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
    ...(input.allowStoredIdentity ? { allowStoredIdentity: true } : {}),
  }, deps.entitlementDeps)
  if (decision.status === 'unavailable') {
    throw new ModelSubscriptionError(
      SUBSCRIPTION_ERROR_CODES.AUTHORITY_UNAVAILABLE,
      'UnlikeOtherAI could not confirm this subscription owner. Try again shortly.',
    )
  }
  if (decision.status === 'denied') return []
  return deps.prisma.modelSubscription.findMany({
    orderBy: [{ provider: 'asc' }, { createdAt: 'asc' }],
    where: {
      organizationId: input.organizationId,
      userId: input.userId,
      ...(input.activeOnly === false ? {} : { status: 'active' }),
    },
  })
}

