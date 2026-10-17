import { Prisma } from '@prisma/client'
import type { SubscriptionCoordinatorDeps } from './coordinator.js'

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
  const pending = await deps.prisma.modelSubscriptionVaultTombstone.findMany({
    orderBy: { createdAt: 'asc' },
    take: options.limit ?? 50,
    where: { deletedAt: null },
  })
  let deleted = 0
  for (const tombstone of pending) {
    try {
      await deps.secretStore.remove(tombstone.vaultSecretName)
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
            lastError: tombstone.lastError?.startsWith('server_codex_retirement:')
              ? 'server_codex_retirement: deletion failed; retry reconciliation.'
              : error instanceof Error ? error.message.slice(0, 500) : 'unknown',
          },
          where: { id: tombstone.id },
        })
        .catch(() => undefined)
    }
  }
  return { deleted }
}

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

/** Raw SQL escape hatch used by the tombstone sweep tests. */
export const subscriptionTombstoneCount = async (
  deps: SubscriptionCoordinatorDeps,
): Promise<number> => {
  const rows = await deps.prisma.$queryRaw<Array<{ count: bigint }>>(
    Prisma.sql`SELECT COUNT(*)::bigint AS count FROM model_subscription_vault_tombstones WHERE deleted_at IS NULL`,
  )
  return Number(rows[0]?.count ?? 0)
}
