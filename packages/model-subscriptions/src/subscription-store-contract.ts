import type { PrismaClient } from '@prisma/client'
import type { SubscriptionSecretStore } from './secret-store.js'

export type SubscriptionCoordinatorDeps = {
  prisma: PrismaClient
  secretStore: SubscriptionSecretStore | null
  now?: () => Date
}

/**
 * The vault secret name for a link. Derived from the subscription id, so it is
 * stable across rotations, unguessable from a user id alone, and recoverable
 * for cleanup after the row is gone.
 */
export const subscriptionSecretName = (subscriptionId: string): string =>
  `model-subscription-${subscriptionId}`
