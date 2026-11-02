import type { SubscriptionCoordinatorDeps } from './coordinator.js'

/** Deployment admission gate: durable tombstones retry; grants never revive. */
export const reconcileRetiredServerCodex = async (
  deps: SubscriptionCoordinatorDeps,
): Promise<{ deleted: number }> => {
  const retired = await deps.prisma.modelSubscription.findMany({ where: { provider: 'openai_codex' } })
  const states = await deps.prisma.modelSubscriptionAuthState.findMany({ where: { provider: 'openai_codex' } })
  if (retired.some((row) => row.status !== 'disconnected' || row.refreshClaimedAt !== null)
    || states.some((row) => row.consumedAt === null
      || JSON.stringify(row.payload) !== JSON.stringify({ retired: true }))) {
    throw new Error('Server Codex retirement is incomplete; keep admission closed and roll forward.')
  }
  const credentials = await deps.prisma.modelSubscriptionCredential.count({
    where: { subscription: { provider: 'openai_codex' } },
  })
  if (credentials) throw new Error('Server Codex credential pointers remain; keep admission closed.')
  // Migration tombstones all derived and published names. Scope deletion by
  // those names and the durable retirement tag, including pending-only logins.
  const names = new Set(retired.map((row) => `model-subscription-${row.id}`))
  for (const state of states) names.add(`pending-${state.token}`)
  const tombstones = await deps.prisma.modelSubscriptionVaultTombstone.findMany({
    where: { OR: [
      { vaultSecretName: { in: [...names] } },
      // Migration tags custom pointers as well, including pending-only logins
      // without an account row. Keep the tag when deletion fails.
      { lastError: { startsWith: 'server_codex_retirement:' }, deletedAt: null },
    ] },
  })
  const pending = tombstones.filter((row) => row.deletedAt === null)
  if (!pending.length) return { deleted: 0 }
  if (!deps.secretStore) throw new Error('Retired credential cleanup requires its original vault; admission stays closed.')
  let deleted = 0
  for (const tombstone of pending) {
    try {
      await deps.secretStore.remove(tombstone.vaultSecretName)
      await deps.prisma.modelSubscriptionVaultTombstone.update({
        where: { id: tombstone.id }, data: { deletedAt: deps.now?.() ?? new Date(), lastError: null },
      })
      deleted++
    } catch {
      await deps.prisma.modelSubscriptionVaultTombstone.update({ where: { id: tombstone.id }, data: {
        attempts: { increment: 1 }, lastError: 'server_codex_retirement: deletion failed; retry reconciliation.',
      } })
      throw new Error('Retired credential deletion failed; keep admission closed and retry reconciliation.')
    }
  }
  return { deleted }
}
