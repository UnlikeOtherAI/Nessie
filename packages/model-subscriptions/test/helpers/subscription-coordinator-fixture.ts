import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'

export type Row = Record<string, unknown>

export const makeFake = (seed: {
  subscription?: Row | null
  membership?: Row | null
  credential?: Row | null
}) => {
  const mints = new Map<string, Row>()
  const state = {
    credential: seed.credential ?? null,
    membership: seed.membership ?? null,
    subscription: seed.subscription ?? null,
    tombstones: [] as Row[],
    updates: [] as Row[],
  }
  const prisma = {
    $executeRaw: async () => 1,
    // This controlled boundary models the two fixed PostgreSQL operations.
    // Their ACLs, original SID/Team binding, lock waits and deadlines are
    // independently exercised against the real restricted database.
    $queryRawUnsafe: async (sql: string, serialized: string) => {
      const input = JSON.parse(serialized) as Row
      const current = state.subscription
      assert.ok(current)
      if (sql === 'SELECT security.reserve_model_subscription_credential_mint($1::jsonb) AS result') {
        assert.equal(current.id, input.subscriptionId)
        assert.equal(current.credentialEpoch, input.expectedEpoch)
        const reservationId = randomUUID(), credentialId = randomUUID()
        const vaultSecretName = `model-subscription-${current.id}-${credentialId}`
        const row = { reservationId, credentialId, vaultSecretName,
          vaultReference: `vault://model-subscriptions/${vaultSecretName}`,
          reservationExpiresAt: new Date(Date.now() + 300_000).toISOString(),
          originalEpoch: current.credentialEpoch, priorId: state.credential?.id ?? null }
        mints.set(reservationId, row)
        state.tombstones.push({ ...row, id: randomUUID(), subscriptionId: current.id,
          organizationId: current.organizationId, teamId: current.teamId, userId: current.userId,
          mintReservationId: reservationId, retirementCaptured: true, deletedAt: null })
        const result = { reservationId, credentialId, vaultSecretName, vaultReference: row.vaultReference,
          reservationExpiresAt: row.reservationExpiresAt }
        return [{ result }]
      }
      assert.equal(sql, 'SELECT security.publish_model_subscription_credential_mint($1::jsonb) AS result')
      const mint = mints.get(String(input.reservationId))
      assert.ok(mint)
      assert.equal(current.credentialEpoch, mint.originalEpoch)
      assert.equal(state.credential?.id ?? null, mint.priorId)
      if (state.credential) state.tombstones.push({ id: randomUUID(), subscriptionId: current.id,
        organizationId: current.organizationId, teamId: current.teamId, userId: current.userId,
        credentialId: state.credential.id, vaultSecretName: state.credential.vaultSecretName,
        retirementCaptured: true, deletedAt: null })
      state.tombstones = state.tombstones.filter((row) => row.mintReservationId !== input.reservationId)
      state.credential = { id: mint.credentialId, subscriptionId: current.id,
        vaultSecretName: mint.vaultSecretName, vaultReference: mint.vaultReference, expiresAt: input.expiresAt }
      state.subscription = { ...current, credentialEpoch: Number(current.credentialEpoch) + 1 }
      mints.delete(String(input.reservationId))
      return [{ result: { subscriptionId: current.id, credentialId: mint.credentialId,
        credentialEpoch: state.subscription.credentialEpoch, vaultSecretName: mint.vaultSecretName,
        vaultReference: mint.vaultReference, expiresAt: input.expiresAt } }]
    },
    $transaction: async (ops: unknown[] | ((tx: PrismaClient) => Promise<unknown>)) => {
      const prior = structuredClone({ credential: state.credential, subscription: state.subscription,
        tombstones: state.tombstones })
      const originalMints = structuredClone([...mints.entries()])
      try { return typeof ops === 'function' ? await ops(prisma) : await Promise.all(ops as Promise<unknown>[]) }
      catch (error) {
        Object.assign(state, prior)
        mints.clear()
        for (const [id, row] of originalMints) mints.set(id, row)
        throw error
      }
    },
    modelSubscription: {
      findFirst: async () => state.subscription,
      findUnique: async () => state.subscription,
      findUniqueOrThrow: async () => { assert.ok(state.subscription); return state.subscription },
      create: async ({ data }: { data: Row }) => {
        state.subscription = { id: randomUUID(), credentialEpoch: 0, ...data }
        return state.subscription
      },
      update: async ({ data }: { data: Row }) => {
        state.subscription = { ...(state.subscription as Row), ...data }
        return state.subscription
      },
      updateMany: async ({ data, where }: { data: Row; where: Row }) => {
        state.updates.push({ data, where })
        const current = state.subscription as Row | null
        if (!current) return { count: 0 }
        // Mirror the conditional UPDATE: the WHERE carries the decision, so a
        // mismatched epoch simply updates nothing.
        if (where.credentialEpoch !== undefined
          && where.credentialEpoch !== current.credentialEpoch) {
          return { count: 0 }
        }
        if (where.refreshClaimedAt instanceof Date
          && (current.refreshClaimedAt as Date | null)?.getTime() !== where.refreshClaimedAt.getTime()) {
          return { count: 0 }
        }
        if ((where.NOT as Row | undefined)?.healthReason === current.healthReason) {
          return { count: 0 }
        }
        state.subscription = { ...current, ...data, ...(typeof data.credentialEpoch === 'object'
          ? { credentialEpoch: Number(current.credentialEpoch) + Number((data.credentialEpoch as Row).increment) }
          : {}) }
        return { count: 1 }
      },
    },
    modelSubscriptionCredential: {
      deleteMany: async ({ where }: { where: Row }) => {
        if (!state.credential || state.credential.id !== where.id) return { count: 0 }
        state.credential = null
        return { count: 1 }
      },
      findUnique: async () => state.credential,
      create: async ({ data }: { data: Row }) => {
        assert.equal(state.credential, null)
        state.credential = data
        return data
      },
      updateMany: async () => ({ count: 1 }),
      upsert: async () => state.credential,
    },
    modelSubscriptionVaultTombstone: {
      create: async ({ data }: { data: Row }) => {
        // The actual PostgreSQL suite separately proves metadata capture; this
        // controlled store fixture models only the issued, captured row.
        const row = { ...data, retirementCaptured: true, deletedAt: null, id: `t-${state.tombstones.length}` }
        state.tombstones.push(row)
        return row
      },
      findMany: async () => state.tombstones.filter((row) => row.deletedAt === null),
      update: async ({ data, where }: { data: Row; where: Row }) => {
        const row = state.tombstones.find((entry) => entry.id === where.id)
        if (row) Object.assign(row, data)
        return row
      },
    },
  } as unknown as PrismaClient
  return { prisma, state }
}
