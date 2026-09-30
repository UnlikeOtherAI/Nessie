import { Prisma } from '@prisma/client'
import { freshTeamAuthority } from '@nessie/runtime'
import { nowOf, personalSubscriptionAuthority, subscriptionSecretName,
  type SubscriptionCoordinatorDeps } from './subscription-authority.js'
import { ModelSubscriptionError, SUBSCRIPTION_ERROR_CODES } from './types.js'

/**
 * Disconnect a link.
 *
 * The tombstone is written in the SAME transaction that removes the pointer,
 * because a cascade that deletes the row without it would strand a live refresh
 * token in the vault that nothing can address any more. The sweep then deletes
 * it idempotently.
 */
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
  const name = subscriptionSecretName(subscription.id)
  await deps.prisma.$transaction([
    deps.prisma.modelSubscriptionVaultTombstone.create({
      data: {
        organizationId: subscription.organizationId, teamId: subscription.teamId,
        userId: subscription.userId,
        vaultSecretName: name,
      },
    }),
    // Agents keep their row and lose the pointer (SetNull). The run-time gate
    // then refuses with a named remedy, which is what a person expects to see.
    deps.prisma.modelSubscriptionCredential.deleteMany({
      where: { subscriptionId: subscription.id },
    }),
    deps.prisma.modelSubscription.update({
      data: { healthReason: 'ok', status: 'disconnected' },
      where: { id: subscription.id },
    }),
  ])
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
  const pending = await deps.prisma.modelSubscriptionVaultTombstone.findMany({
    orderBy: { createdAt: 'asc' },
    take: options.limit ?? 50,
    where: { deletedAt: null, organizationId: authority.scope.organizationId, teamId: authority.scope.teamId,
      ...(authority.scope.principalKind === 'user' ? { userId: authority.scope.principalId } : {}) },
  })
  let deleted = 0
  for (const tombstone of pending) {
    try {
      await freshTeamAuthority()
      await deps.secretStore.remove(tombstone.vaultSecretName)
      await freshTeamAuthority()
      await deps.prisma.modelSubscriptionVaultTombstone.update({
        data: { deletedAt: nowOf(deps) },
        where: { id: tombstone.id },
      })
      deleted += 1
    } catch (error) {
      await deps.prisma.modelSubscriptionVaultTombstone
        .update({
          data: {
            attempts: { increment: 1 },
            lastError: error instanceof Error ? error.message.slice(0, 500) : 'unknown',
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
