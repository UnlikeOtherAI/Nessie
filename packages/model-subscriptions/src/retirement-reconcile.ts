import type { Prisma } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import type { SubscriptionCoordinatorDeps } from './coordinator.js'

type TombstonePayload = {
  userId?: string
  vaultSecretName?: string
  attempts?: number
  lastError?: string | null
  deletedAt?: string | null
}

const parseTombstonePayload = (value: Prisma.JsonValue | null): TombstonePayload =>
  (value && typeof value === 'object' && !Array.isArray(value))
    ? value as TombstonePayload
    : {}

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
  const rows = await deps.prisma.operationReceipt.findMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.MODEL_SUBSCRIPTION_VAULT_TOMBSTONE,
      status: 'pending',
    },
  })
  const pending = rows
    .map((row) => ({ row, payload: parseTombstonePayload(row.payload) }))
    .filter(({ payload }) => {
      if (payload.deletedAt) return false
      const name = typeof payload.vaultSecretName === 'string' ? payload.vaultSecretName : ''
      const lastError = typeof payload.lastError === 'string' ? payload.lastError : ''
      return names.has(name) || lastError.startsWith('server_codex_retirement:')
    })
  if (!pending.length) return { deleted: 0 }
  if (!deps.secretStore) throw new Error('Retired credential cleanup requires its original vault; admission stays closed.')
  let deleted = 0
  for (const { row, payload } of pending) {
    const vaultSecretName = typeof payload.vaultSecretName === 'string' ? payload.vaultSecretName : ''
    try {
      await deps.secretStore.remove(vaultSecretName)
      const now = deps.now?.() ?? new Date()
      await deps.prisma.operationReceipt.update({
        where: {
          scopeKind_scopeId_operationKey: {
            scopeKind: row.scopeKind,
            scopeId: row.scopeId,
            operationKey: row.operationKey,
          },
        },
        data: {
          status: 'deleted',
          payload: { ...payload, deletedAt: now.toISOString(), lastError: null } as Prisma.InputJsonValue,
        },
      })
      deleted++
    } catch {
      await deps.prisma.operationReceipt.update({
        where: {
          scopeKind_scopeId_operationKey: {
            scopeKind: row.scopeKind,
            scopeId: row.scopeId,
            operationKey: row.operationKey,
          },
        },
        data: {
          payload: {
            ...payload,
            attempts: (typeof payload.attempts === 'number' ? payload.attempts : 0) + 1,
            lastError: 'server_codex_retirement: deletion failed; retry reconciliation.',
          } as Prisma.InputJsonValue,
        },
      })
      throw new Error('Retired credential deletion failed; keep admission closed and retry reconciliation.')
    }
  }
  return { deleted }
}
