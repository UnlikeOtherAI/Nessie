import type { ModelSubscription, ModelSubscriptionCredential, PrismaClient } from '@prisma/client'
import { freshTeamAuthority } from '@nessie/runtime'
import { z } from 'zod'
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

/** Each explicit link has its own immutable pointer; ordinary refresh keeps that actual pointer. */
export const subscriptionSecretName = (subscriptionId: string, credentialId: string): string =>
  `model-subscription-${z.string().uuid().parse(subscriptionId)}-${z.string().uuid().parse(credentialId)}`

export const requireOriginalCredentialName = (
  subscription: ModelSubscription, credential: ModelSubscriptionCredential,
): string => {
  if (credential.subscriptionId !== subscription.id
    || credential.vaultSecretName !== subscriptionSecretName(subscription.id, credential.id)) {
    throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.CREDENTIAL_MISSING,
      'That personal subscription needs to be reconnected.')
  }
  return credential.vaultSecretName
}

/** Recheck the exact captured pointer and epoch rather than adopting a replacement after an await. */
export const requireOriginalSubscriptionPointer = async (
  prisma: Pick<PrismaClient, 'modelSubscription' | 'modelSubscriptionCredential'>,
  original: ModelSubscription, credential: ModelSubscriptionCredential | null, requireActive = true,
): Promise<ModelSubscription> => {
  const authority = await personalSubscriptionAuthority(original.organizationId, original.userId)
  if (authority.scope.teamId !== original.teamId) {
    throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.NOT_FOUND,
      'That personal subscription is no longer linked.')
  }
  const current = await prisma.modelSubscription.findFirst({ where: {
    id: original.id, organizationId: original.organizationId, teamId: original.teamId, userId: original.userId,
  } })
  const pointer = await prisma.modelSubscriptionCredential.findUnique({ where: { subscriptionId: original.id } })
  if (!current || current.id !== original.id || current.organizationId !== original.organizationId
    || current.teamId !== original.teamId || current.userId !== original.userId
    || current.credentialEpoch !== original.credentialEpoch || (requireActive && current.status !== 'active')
    || (credential === null ? pointer !== null
      : !pointer || pointer.id !== credential.id || pointer.vaultSecretName !== credential.vaultSecretName)) {
    throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.CREDENTIAL_MISSING,
      'That personal subscription needs to be reconnected.')
  }
  if (pointer) requireOriginalCredentialName(current, pointer)
  return current
}
