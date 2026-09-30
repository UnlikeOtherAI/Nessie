import type { Prisma, ModelSubscription, ModelSubscriptionCredential } from '@prisma/client'
import { personalSubscriptionAuthority, requireOriginalCredentialName, requireOriginalSubscriptionPointer,
  type SubscriptionCoordinatorDeps } from './subscription-authority.js'
import { ModelSubscriptionError, SUBSCRIPTION_ERROR_CODES } from './types.js'

/** Capture the actual immutable credential while it exists, then delete only that exact pointer. */
export const retireOriginalSubscriptionCredential = async (
  tx: Prisma.TransactionClient, subscription: ModelSubscription, credential: ModelSubscriptionCredential,
): Promise<void> => {
  const data = { organizationId: subscription.organizationId, teamId: subscription.teamId, userId: subscription.userId,
    subscriptionId: subscription.id, credentialId: credential.id,
    vaultSecretName: requireOriginalCredentialName(subscription, credential) }
  await tx.modelSubscriptionVaultTombstone.create({ data })
  const removed = await tx.modelSubscriptionCredential.deleteMany({ where: {
    id: credential.id, subscriptionId: subscription.id, vaultSecretName: credential.vaultSecretName,
  } })
  if (removed.count !== 1) {
    throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.CREDENTIAL_MISSING,
      'That personal subscription needs to be reconnected.')
  }
}

/** Disconnect preserves an exact retirement handle in the transaction that removes its pointer. */
export const disconnectSubscription = async (
  deps: SubscriptionCoordinatorDeps,
  input: { subscriptionId: string; organizationId: string; userId?: string },
): Promise<void> => {
  const authority = await personalSubscriptionAuthority(input.organizationId, input.userId)
  const subscription = await deps.prisma.modelSubscription.findFirst({
    where: {
      id: input.subscriptionId,
      organizationId: input.organizationId,
      teamId: authority.scope.teamId, userId: authority.scope.principalId,
    },
  })
  if (!subscription) {
    throw new ModelSubscriptionError(
      SUBSCRIPTION_ERROR_CODES.NOT_FOUND,
      'That personal subscription is no longer linked.',
    )
  }
  const credential = await deps.prisma.modelSubscriptionCredential.findUnique({
    where: { subscriptionId: subscription.id },
  })
  await deps.prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(
      ${`nessie.parent.metadata.v1:${subscription.organizationId}:${subscription.teamId}`},2300))`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`nessie:model-subscription:${subscription.id}`}))`
    await requireOriginalSubscriptionPointer(tx, subscription, credential, false)
    if (credential) await retireOriginalSubscriptionCredential(tx, subscription, credential)
    const updated = await tx.modelSubscription.updateMany({
      data: { credentialEpoch: { increment: 1 }, healthReason: 'ok', status: 'disconnected', refreshClaimedAt: null },
      where: { id: subscription.id, credentialEpoch: subscription.credentialEpoch },
    })
    if (updated.count !== 1) {
      throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.CREDENTIAL_MISSING,
        'That personal subscription needs to be reconnected.')
    }
  })
}
