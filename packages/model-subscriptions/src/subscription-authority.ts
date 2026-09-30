import type { PrismaClient } from '@prisma/client'
import { freshTeamAuthority } from '@nessie/runtime'
import type { SubscriptionSecretStore } from './secret-store.js'
import { ModelSubscriptionError, SUBSCRIPTION_ERROR_CODES } from './types.js'

export type SubscriptionCoordinatorDeps = {
  prisma: PrismaClient
  secretStore: SubscriptionSecretStore | null
  now?: () => Date
}

export const requireStore = (deps: SubscriptionCoordinatorDeps): SubscriptionSecretStore => {
  if (!deps.secretStore) {
    throw new ModelSubscriptionError(
      SUBSCRIPTION_ERROR_CODES.VAULT_UNAVAILABLE,
      'Personal subscriptions are not available on this deployment.',
      'The credential vault is not configured.',
    )
  }
  return deps.secretStore
}

export const nowOf = (deps: SubscriptionCoordinatorDeps): Date => deps.now?.() ?? new Date()

export const personalSubscriptionAuthority = async (organizationId: string, userId?: string) => {
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== organizationId || authority.scope.principalKind !== 'user'
    || (userId !== undefined && authority.scope.principalId !== userId)) {
    throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.NOT_FOUND,
      'That personal subscription is no longer linked.')
  }
  return authority
}

/**
 * The vault secret name for a link. Derived from the subscription id, so it is
 * stable across rotations, unguessable from a user id alone, and recoverable
 * for cleanup after the row is gone.
 */
export const subscriptionSecretName = (subscriptionId: string): string =>
  `model-subscription-${subscriptionId}`

