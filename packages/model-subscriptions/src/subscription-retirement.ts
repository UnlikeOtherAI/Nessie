import { Prisma, type ModelSubscription, type ModelSubscriptionCredential } from '@prisma/client'
import { freshTeamAuthority } from '@nessie/runtime'
import { z } from 'zod'
import { nowOf, personalSubscriptionAuthority, requireOriginalCredentialName, requireOriginalSubscriptionPointer,
  subscriptionSecretName,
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
  await sweepSubscriptionVaultTombstones(deps, { limit: 10 })
}

/**
 * Delete vault secrets whose pointers are gone. Idempotent by construction: an
 * already-absent secret counts as deleted, so a retry after a partial failure
 * converges instead of erroring forever.
 */
export const sweepSubscriptionVaultTombstones = async (
  deps: SubscriptionCoordinatorDeps,
  options: { limit?: number } = {},
): Promise<{ deleted: number }> => {
  if (!deps.secretStore) return { deleted: 0 }
  const authority = await freshTeamAuthority()
  if (authority.scope.principalKind !== 'user') {
    throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.NOT_FOUND,
      'That personal subscription is no longer linked.')
  }
  const pending = await deps.prisma.modelSubscriptionVaultTombstone.findMany({
    orderBy: { createdAt: 'asc' },
    take: options.limit ?? 50,
    where: { deletedAt: null, organizationId: authority.scope.organizationId, teamId: authority.scope.teamId,
      userId: authority.scope.principalId },
  })
  let deleted = 0
  for (const tombstone of pending) {
    try {
      const original = z.object({ subscriptionId: z.string().uuid(), credentialId: z.string().uuid(),
        retirementCaptured: z.literal(true) }).passthrough().parse(tombstone)
      if (tombstone.organizationId !== authority.scope.organizationId || tombstone.teamId !== authority.scope.teamId
        || tombstone.userId !== authority.scope.principalId
        || tombstone.vaultSecretName !== subscriptionSecretName(original.subscriptionId, original.credentialId)) {
        throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.NOT_FOUND,
          'That personal subscription is no longer linked.')
      }
      await freshTeamAuthority()
      await deps.secretStore.remove(tombstone.vaultSecretName)
      await freshTeamAuthority()
      await deps.prisma.modelSubscriptionVaultTombstone.update({
        data: { deletedAt: nowOf(deps) },
        where: { id: tombstone.id },
      })
      deleted += 1
    } catch {
      await freshTeamAuthority()
      await deps.prisma.modelSubscriptionVaultTombstone
        .update({
          data: {
            attempts: { increment: 1 },
            lastError: 'SUBSCRIPTION_SECRET_REMOVE_FAILED',
          },
          where: { id: tombstone.id },
        })
        .catch(() => undefined)
    }
  }
  return { deleted }
}

/** Raw SQL escape hatch used by the tombstone sweep tests. */
export const subscriptionTombstoneCount = async (
  deps: SubscriptionCoordinatorDeps,
): Promise<number> => {
  const rows = await deps.prisma.$queryRaw<Array<{ count: bigint }>>(
    Prisma.sql`SELECT COUNT(*)::bigint AS count FROM model_subscription_vault_tombstones WHERE deleted_at IS NULL`,
  )
  return Number(rows[0]?.count ?? 0)
}
