import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FundingOwnerAuthority } from './agent-funding.js'
import type { SubscriptionSecretStore } from './secret-store.js'
import { ModelSubscriptionError, SUBSCRIPTION_ERROR_CODES } from './types.js'

export type SubscriptionCoordinatorDeps = {
  prisma: PrismaClient
  secretStore: SubscriptionSecretStore | null
  /** The admitted actor, including its private application authority carrier. */
  sourceActor?: AuthorizedActionContext
  /** Runs retain their original funding owner's live, scoped reader. */
  ownerAuthority?: FundingOwnerAuthority
  now?: () => Date
}

export const nowOf = (deps: SubscriptionCoordinatorDeps): Date => deps.now?.() ?? new Date()

export const requireStore = (deps: SubscriptionCoordinatorDeps): SubscriptionSecretStore => {
  if (!deps.secretStore) throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.VAULT_UNAVAILABLE,
    'Personal subscriptions are not available on this deployment.', 'The credential vault is not configured.')
  return deps.secretStore
}

export const epochConflict = () => new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.EPOCH_CONFLICT,
  'This subscription changed while its credential was being published. Try again.')
