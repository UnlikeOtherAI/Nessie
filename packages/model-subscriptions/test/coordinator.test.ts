import assert from 'node:assert/strict'
import { test as nodeTest, type TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import { createTeamSessionAdmitter, withTeamAuthority, type TeamAuthorityRecord } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import {
  createInMemorySubscriptionSecretStore,
  disconnectSubscription,
  linkSubscription,
  loadSpendableSubscription,
  recordSubscriptionFailure,
  recordSubscriptionSuccess,
  resolveSubscriptionCredential,
  subscriptionSecretName,
  sweepSubscriptionVaultTombstones,
} from '../src/index.js'
import { ModelSubscriptionError } from '../src/types.js'

const ORG_ID = '2e9c0000-1000-4000-8000-000000000001'
const TEAM_ID = '2e9c0000-2000-4000-8000-000000000001'
const USER_ID = '2e9c0000-3000-4000-8000-000000000001'

// This fake supplies a trusted source record to the real admission issuer.
// Product code receives its signed, branded original frame; no tuple is cast
// into an authority and no database/provider fake grants a membership.
const test = (name: string, body: (t: TestContext, original: { revoke: () => void }) => Promise<void>) =>
  nodeTest(name, async (t) => {
    let revoked = false
    const source: TeamAuthorityRecord = {
      organizationId: ORG_ID, teamId: TEAM_ID, principalKind: 'user', principalId: USER_ID,
      subjectVersion: '0', authorityKind: 'human_session', authorityRef: randomUUID(), authorityFence: '0',
      evidenceDigest: '0'.repeat(64), externalOrganizationId: null, externalTeamId: null,
      uoaSubject: null, uoaTokenVersion: null, localOrganizationRole: 'admin', localTeamRole: 'member',
      sourceMode: 'interactive', expiresAt: Date.now() + 60_000,
    }
    const issuer = createTeamSessionAdmitter({ uoaConfigured: false,
      resolveAuthority: async (proof: string) => proof === source.authorityRef && !revoked ? source : null })
    await withTeamAuthority(await issuer.authorize(source.authorityRef), () =>
      body(t, { revoke: () => { revoked = true } }))
  })

/**
 * These exercise the rules that make a credential safe to share between a
 * person and their unattended agents: liveness re-derivation, the epoch guard
 * on failure transitions, and the vault tombstone that stops a live refresh
 * token outliving its pointer.
 */

type Row = Record<string, unknown>

const makeFake = (seed: {
  subscription?: Row | null
  membership?: Row | null
  credential?: Row | null
}) => {
  const state = {
    credential: seed.credential ?? null,
    membership: seed.membership ?? null,
    subscription: seed.subscription ?? null,
    tombstones: [] as Row[],
    updates: [] as Row[],
  }
  const prisma = {
    $transaction: async (ops: unknown[]) => Promise.all(ops as Promise<unknown>[]),
    modelSubscription: {
      findFirst: async () => state.subscription,
      findUnique: async () => state.subscription,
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
        if ((where.NOT as Row | undefined)?.healthReason === current.healthReason) {
          return { count: 0 }
        }
        state.subscription = { ...current, ...data }
        return { count: 1 }
      },
    },
    modelSubscriptionCredential: {
      deleteMany: async () => ({ count: 1 }),
      findUnique: async () => state.credential,
      updateMany: async () => ({ count: 1 }),
      upsert: async () => state.credential,
    },
    modelSubscriptionVaultTombstone: {
      create: async ({ data }: { data: Row }) => {
        const row = { ...data, deletedAt: null, id: `t-${state.tombstones.length}` }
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

const ACTIVE_SUBSCRIPTION = {
  createdAt: new Date(),
  credentialEpoch: 3,
  healthReason: 'ok',
  id: '11111111-1111-4111-8111-111111111111',
  organizationId: ORG_ID,
  teamId: TEAM_ID,
  provider: 'glm',
  providerAccountId: 'acct-1',
  status: 'active',
  userId: USER_ID,
}

test('a revoked original source cannot spend its subscription despite a live local mirror', async (_t, original) => {
  const { prisma } = makeFake({ membership: { deactivatedAt: null }, subscription: ACTIVE_SUBSCRIPTION })
  original.revoke()
  await assert.rejects(loadSpendableSubscription({ prisma, secretStore: null },
    { organizationId: ORG_ID, subscriptionId: ACTIVE_SUBSCRIPTION.id }), { code: 'AUTHORITY_REVOKED' })
})

test('a subscription belonging to another person is indistinguishable from absent', async () => {
  const { prisma } = makeFake({
    membership: { deactivatedAt: null },
    subscription: ACTIVE_SUBSCRIPTION,
  })
  await assert.rejects(
    loadSpendableSubscription(
      { prisma, secretStore: null },
      {
        expectedOwnerUserId: 'someone-else',
        organizationId: ORG_ID,
        subscriptionId: ACTIVE_SUBSCRIPTION.id,
      },
    ),
    (error: unknown) =>
      error instanceof ModelSubscriptionError
      && error.code === 'MODEL_SUBSCRIPTION_NOT_FOUND',
  )
})

test('a stale 401 cannot mark a freshly relinked subscription as broken', async () => {
  // The delayed-failure race: a request made with credential generation 2
  // answers 401 after the person has already relinked (generation 3). Without
  // the epoch guard this would show a relink button on a healthy link.
  const { prisma, state } = makeFake({
    membership: { deactivatedAt: null },
    subscription: { ...ACTIVE_SUBSCRIPTION, credentialEpoch: 3 },
  })
  const stale = await recordSubscriptionFailure(
    { prisma, secretStore: null },
    { epoch: 2, kind: 'auth', subscriptionId: ACTIVE_SUBSCRIPTION.id },
  )
  assert.equal(stale.transitioned, false)
  assert.equal((state.subscription as Row).status, 'active')

  const current = await recordSubscriptionFailure(
    { prisma, secretStore: null },
    { epoch: 3, kind: 'auth', subscriptionId: ACTIVE_SUBSCRIPTION.id },
  )
  assert.equal(current.transitioned, true)
  assert.equal((state.subscription as Row).status, 'needs_reauthorization')
})

test('a quota refusal never presents itself as a dead credential', async () => {
  const { prisma, state } = makeFake({
    membership: { deactivatedAt: null },
    subscription: { ...ACTIVE_SUBSCRIPTION },
  })
  await recordSubscriptionFailure(
    { prisma, secretStore: null },
    { epoch: 3, kind: 'quota', subscriptionId: ACTIVE_SUBSCRIPTION.id },
  )
  assert.equal((state.subscription as Row).status, 'active')
  assert.equal((state.subscription as Row).healthReason, 'quota_exhausted')
})

test('resolving a credential reads the bundle from the vault, never the database', async () => {
  const store = createInMemorySubscriptionSecretStore()
  const name = subscriptionSecretName(ACTIVE_SUBSCRIPTION.id)
  await store.write({ bundle: { accessToken: 'key-live' }, name })
  const { prisma } = makeFake({
    credential: { vaultSecretName: name },
    membership: { deactivatedAt: null },
    subscription: ACTIVE_SUBSCRIPTION,
  })
  const resolved = await resolveSubscriptionCredential(
    { prisma, secretStore: store },
    { organizationId: ORG_ID, subscriptionId: ACTIVE_SUBSCRIPTION.id },
  )
  assert.equal(resolved.accessToken, 'key-live')
  assert.equal(resolved.epoch, 3)
  assert.equal(resolved.baseUrl, 'https://api.z.ai/api/paas/v4')
  assert.equal(resolved.runtimeProvider, 'openai-compatible')
})

test('linking without a configured vault refuses instead of storing in Postgres', async () => {
  const { prisma } = makeFake({ membership: { deactivatedAt: null } })
  await assert.rejects(
    linkSubscription(
      { prisma, secretStore: null },
      {
        bundle: { accessToken: 'sk-whatever-123456' },
        organizationId: ORG_ID,
        providerKey: 'kimi',
        userId: USER_ID,
      },
    ),
    (error: unknown) =>
      error instanceof ModelSubscriptionError
      && error.code === 'MODEL_SUBSCRIPTION_VAULT_UNAVAILABLE',
  )
})

test('disconnect tombstones the vault secret and the sweep deletes it', async () => {
  // Without the tombstone a cascade would strand a live refresh token that
  // nothing in the database can address any more.
  const store = createInMemorySubscriptionSecretStore()
  const name = subscriptionSecretName(ACTIVE_SUBSCRIPTION.id)
  await store.write({ bundle: { accessToken: 'key-live' }, name })
  const { prisma, state } = makeFake({
    credential: { vaultSecretName: name },
    membership: { deactivatedAt: null },
    subscription: ACTIVE_SUBSCRIPTION,
  })

  await disconnectSubscription(
    { prisma, secretStore: store },
    { organizationId: ORG_ID, subscriptionId: ACTIVE_SUBSCRIPTION.id, userId: USER_ID },
  )
  assert.equal(state.tombstones.length, 1)
  assert.equal(store.entries.has(name), false)
  assert.equal((state.subscription as Row).status, 'disconnected')

  // Idempotent: an already-absent secret counts as deleted, so a retry after a
  // partial failure converges rather than erroring forever.
  const again = await sweepSubscriptionVaultTombstones({ prisma, secretStore: store })
  assert.equal(again.deleted, 0)
})

test('vault retirement failures persist only the fixed reason and never provider text', async () => {
  const sentinel = 'PRIVATE-PROVIDER-RESPONSE-AND-CREDENTIAL-SENTINEL'
  const { prisma, state } = makeFake({ subscription: ACTIVE_SUBSCRIPTION })
  const secretStore = {
    read: async () => null,
    write: async () => undefined,
    remove: async () => { throw new Error(sentinel) },
  }
  await disconnectSubscription({ prisma, secretStore }, {
    organizationId: ORG_ID, subscriptionId: ACTIVE_SUBSCRIPTION.id, userId: USER_ID,
  })
  assert.equal(state.tombstones.length, 1)
  assert.equal(state.tombstones[0]?.deletedAt, null)
  assert.equal(state.tombstones[0]?.lastError, 'SUBSCRIPTION_SECRET_REMOVE_FAILED')
  assert.ok(!JSON.stringify(state).includes(sentinel))
})

test('a terminal provider rejection degrades subscription health to error', async () => {
  const { prisma, state } = makeFake({
    membership: { deactivatedAt: null },
    subscription: ACTIVE_SUBSCRIPTION,
  })
  const result = await recordSubscriptionFailure(
    { prisma, secretStore: null },
    { detail: 'Invalid model', epoch: 3, kind: 'rejected', subscriptionId: ACTIVE_SUBSCRIPTION.id },
  )
  assert.equal(result.transitioned, true)
  assert.equal((state.subscription as Row).status, 'error')
  assert.equal((state.subscription as Row).healthReason, 'provider_rejected')
  assert.equal((state.subscription as Row).healthDetail, 'Invalid model')
})

test('a success records lastUsedAt and clears prior poor health', async () => {
  const { prisma, state } = makeFake({
    membership: { deactivatedAt: null },
    subscription: {
      ...ACTIVE_SUBSCRIPTION,
      healthDetail: 'out of quota',
      healthReason: 'quota_exhausted',
    },
  })
  await recordSubscriptionSuccess(
    { prisma, secretStore: null },
    { epoch: 3, subscriptionId: ACTIVE_SUBSCRIPTION.id },
  )
  assert.equal((state.subscription as Row).healthReason, 'ok')
  assert.equal((state.subscription as Row).healthDetail, null)
  assert.ok((state.subscription as Row).lastUsedAt instanceof Date)
})

test('revocation while vault bytes are awaited prevents returning the original credential', async (_t, original) => {
  const { prisma } = makeFake({ subscription: ACTIVE_SUBSCRIPTION,
    credential: { vaultSecretName: 'fixture-only' } })
  let entered!: () => void
  let resume!: () => void
  const started = new Promise<void>((resolve) => { entered = resolve })
  const held = new Promise<void>((resolve) => { resume = resolve })
  const secretStore = {
    read: async () => { entered(); await held; return { accessToken: 'PRIVATE-FIXTURE-TOKEN' } },
    write: async () => { assert.fail('A read cannot publish a new credential') },
    remove: async () => { assert.fail('A read cannot retire a credential') },
  }
  const pending = resolveSubscriptionCredential({ prisma, secretStore },
    { organizationId: ORG_ID, subscriptionId: ACTIVE_SUBSCRIPTION.id })
  const refused = assert.rejects(pending, { code: 'AUTHORITY_REVOKED' })
  await started
  original.revoke()
  resume()
  await refused
})

test('a mismatched personal linking target is refused before provider or vault work', async () => {
  const { prisma } = makeFake({ subscription: ACTIVE_SUBSCRIPTION })
  const secretStore = { read: async () => { assert.fail('No credential read') },
    write: async () => { assert.fail('No credential write') }, remove: async () => undefined }
  await assert.rejects(linkSubscription({ prisma, secretStore }, {
    organizationId: ORG_ID, userId: randomUUID(), providerKey: 'glm', bundle: { accessToken: 'fixture' },
  }), { code: 'MODEL_SUBSCRIPTION_NOT_FOUND' })
})
