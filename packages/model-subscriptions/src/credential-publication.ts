import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import type { SubscriptionCredentialBundle } from './types.js'
import { epochConflict, nowOf, requireStore, type SubscriptionCoordinatorDeps } from './coordinator-context.js'

/** The legacy spelling is read/retirement-only. Every new write names a unique generation. */
export const subscriptionSecretName = (subscriptionId: string, generation?: string): string =>
  `model-subscription-${subscriptionId}${generation ? `-${generation}` : ''}`

const STAGING_MS = 120_000
const DELETION_LEASE_MS = 120_000
type Owner = { organizationId: string; userId: string }
export type StagedSubscriptionSecret = Owner & { id: string; name: string; publishUntil: Date }

/** Journal the name BEFORE reaching the vault, including writes whose response is lost. */
export const stageSubscriptionSecret = async (deps: SubscriptionCoordinatorDeps,
  input: Owner & { subscriptionId: string; bundle: SubscriptionCredentialBundle },
): Promise<StagedSubscriptionSecret> => {
  const store = requireStore(deps)
  const name = subscriptionSecretName(input.subscriptionId, randomUUID())
  const publishUntil = new Date(nowOf(deps).getTime() + STAGING_MS)
  const row = await deps.prisma.modelSubscriptionVaultTombstone.create({ data: {
    organizationId: input.organizationId, userId: input.userId, vaultSecretName: name,
    publishUntil, deleteAfter: publishUntil,
  } })
  try {
    await store.write({ name, bundle: input.bundle })
    if (nowOf(deps) >= publishUntil) throw epochConflict()
  } catch (error) {
    // A late result must rearm even a deletion that finished while this process was paused.
    await deps.prisma.modelSubscriptionVaultTombstone.update({ where: { id: row.id }, data: {
      publishUntil: null, deletedAt: null, deletionClaimId: null,
      deleteAfter: new Date(nowOf(deps).getTime() + 30_000),
    } })
    throw error
  }
  return { id: row.id, name, publishUntil, organizationId: input.organizationId, userId: input.userId }
}

/** The pointer and removal of its staging cleanup intent commit together. */
export const publishSubscriptionSecret = async (
  tx: Prisma.TransactionClient, staged: StagedSubscriptionSecret, now: Date,
): Promise<void> => {
  const claimed = await tx.modelSubscriptionVaultTombstone.deleteMany({ where: {
    id: staged.id, vaultSecretName: staged.name, deletedAt: null, deletionClaimId: null,
    publishUntil: { gt: now },
  } })
  if (claimed.count !== 1) throw epochConflict()
}

export const retireSubscriptionSecret = async (
  tx: Prisma.TransactionClient, owner: Owner, name: string,
): Promise<void> => {
  await tx.modelSubscriptionVaultTombstone.create({ data: {
    organizationId: owner.organizationId, userId: owner.userId, vaultSecretName: name,
  } })
}

/** Claim deletion before I/O; publication and deletion cannot both win the journal row. */
export const sweepSubscriptionVaultTombstones = async (
  deps: SubscriptionCoordinatorDeps, options: { limit?: number } = {},
): Promise<{ deleted: number }> => {
  if (!deps.secretStore) return { deleted: 0 }
  const pending = await deps.prisma.modelSubscriptionVaultTombstone.findMany({
    where: { deletedAt: null, deleteAfter: { lte: nowOf(deps) } },
    orderBy: { deleteAfter: 'asc' }, take: Math.min(Math.max(options.limit ?? 50, 1), 100),
  })
  let deleted = 0
  for (const tombstone of pending) {
    const claim = randomUUID()
    const admitted = await deps.prisma.$transaction(async tx => {
      const now = nowOf(deps)
      const changed = await tx.modelSubscriptionVaultTombstone.updateMany({ where: {
        id: tombstone.id, deletedAt: null, deleteAfter: { lte: now },
        OR: [{ publishUntil: null }, { publishUntil: { lte: now } }],
      }, data: { publishUntil: null, deletionClaimId: claim,
        deleteAfter: new Date(now.getTime() + DELETION_LEASE_MS) } })
      if (changed.count !== 1) return false
      // Legacy stable-name tombstones may still name an active grant. New writers
      // never reuse that name; defer it until its actual pointer has been retired.
      const active = await tx.modelSubscriptionCredential.findFirst({
        where: { vaultSecretName: tombstone.vaultSecretName }, select: { id: true },
      })
      const pendingState = await tx.modelSubscriptionAuthState.findFirst({ where: {
        consumedAt: null, payload: { path: ['pendingSecretName'], equals: tombstone.vaultSecretName },
      }, select: { token: true } })
      if (active || pendingState) {
        await tx.modelSubscriptionVaultTombstone.update({ where: { id: tombstone.id },
          data: { deletionClaimId: null } })
        return false
      }
      return true
    })
    if (!admitted) continue
    try {
      await deps.secretStore.remove(tombstone.vaultSecretName)
      const result = await deps.prisma.modelSubscriptionVaultTombstone.updateMany({
        where: { id: tombstone.id, deletionClaimId: claim },
        data: { deletedAt: nowOf(deps), deletionClaimId: null },
      })
      deleted += result.count
    } catch {
      await deps.prisma.modelSubscriptionVaultTombstone.updateMany({
        where: { id: tombstone.id, deletionClaimId: claim }, data: {
          attempts: { increment: 1 }, deletionClaimId: null,
          lastError: tombstone.lastError?.startsWith('server_codex_retirement:')
            ? 'server_codex_retirement: deletion failed; retry reconciliation.' : 'Vault deletion failed; retry reconciliation.',
        },
      })
    }
  }
  return { deleted }
}

export const subscriptionTombstoneCount = async (deps: SubscriptionCoordinatorDeps): Promise<number> => {
  const rows = await deps.prisma.$queryRaw<Array<{ count: bigint }>>(
    Prisma.sql`SELECT COUNT(*)::bigint AS count FROM model_subscription_vault_tombstones WHERE deleted_at IS NULL`)
  return Number(rows[0]?.count ?? 0)
}
