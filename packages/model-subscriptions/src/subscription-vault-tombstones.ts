import { Prisma } from '@prisma/client'
import { nowOf } from './subscription-time.js'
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

/** Raw SQL escape hatch used by the tombstone sweep tests. */
export const subscriptionTombstoneCount = async (
  deps: SubscriptionCoordinatorDeps,
): Promise<number> => {
  const rows = await deps.prisma.$queryRaw<Array<{ count: bigint }>>(
    Prisma.sql`SELECT COUNT(*)::bigint AS count FROM model_subscription_vault_tombstones WHERE deleted_at IS NULL`,
  )
  return Number(rows[0]?.count ?? 0)
}
