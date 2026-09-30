import assert from 'node:assert/strict'
import { test as nodeTest, type TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import {
  createInMemorySubscriptionSecretStore,
  disconnectSubscription,
  linkSubscription,
  loadSpendableSubscription,
  recordSubscriptionFailure,
  recordSubscriptionSuccess,
  resolveSubscriptionCredential,
  subscriptionSecretName,
} from '../src/index.js'
import { ModelSubscriptionError } from '../src/types.js'
import { makeFake, type Row } from './helpers/subscription-coordinator-fixture.js'
import { ORG_ID, TEAM_ID, USER_ID, withSubscriptionFixtureAuthority } from './helpers/subscription-authority-fixture.js'

// This fake supplies a trusted source record to the real admission issuer.
// Product code receives its signed, branded original frame; no tuple is cast
// into an authority and no database/provider fake grants a membership.
const test = (name: string, body: (t: TestContext, original: { revoke: () => void }) => Promise<void>) =>
  nodeTest(name, (t) => withSubscriptionFixtureAuthority((original) => body(t, original)))

/**
 * These exercise the rules that make a credential safe to share between a
 * person and their unattended agents: liveness re-derivation, the epoch guard
 * on failure transitions, and the vault tombstone that stops a live refresh
 * token outliving its pointer.
 */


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
const CREDENTIAL_ID = '22222222-2222-4222-8222-222222222222'
const credential = (id = CREDENTIAL_ID) => ({ id, subscriptionId: ACTIVE_SUBSCRIPTION.id,
  vaultSecretName: subscriptionSecretName(ACTIVE_SUBSCRIPTION.id, id) })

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
  const name = credential().vaultSecretName
  await store.write({ bundle: { accessToken: 'key-live' }, name })
  const { prisma } = makeFake({
    credential: credential(),
    membership: { deactivatedAt: null },
    subscription: ACTIVE_SUBSCRIPTION,
  })
  const resolved = await resolveSubscriptionCredential(
    { prisma, secretStore: store },
    { organizationId: ORG_ID, subscriptionId: ACTIVE_SUBSCRIPTION.id },
  )
  assert.equal(resolved.accessToken, 'key-live')
  assert.equal(resolved.epoch, 3)
  assert.equal(resolved.baseUrl, 'https://api.z.ai/api/coding/paas/v4')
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

test('disconnect retires the pointer and queues its exact vault address without external work', async () => {
  // Without the tombstone a cascade would strand a live refresh token that
  // nothing in the database can address any more.
  const store = createInMemorySubscriptionSecretStore()
  const name = credential().vaultSecretName
  await store.write({ bundle: { accessToken: 'key-live' }, name })
  const { prisma, state } = makeFake({
    credential: credential(),
    membership: { deactivatedAt: null },
    subscription: ACTIVE_SUBSCRIPTION,
  })

  await disconnectSubscription(
    { prisma, secretStore: store },
    { organizationId: ORG_ID, subscriptionId: ACTIVE_SUBSCRIPTION.id, userId: USER_ID },
  )
  assert.equal(state.tombstones.length, 1)
  assert.equal(store.entries.has(name), true)
  assert.equal((state.subscription as Row).status, 'disconnected')
  assert.equal(state.credential, null)
  assert.equal(state.tombstones[0]?.deletedAt, null)
})

test('disconnect reaches no vault operation and persists no provider response', async () => {
  const sentinel = 'PRIVATE-PROVIDER-RESPONSE-AND-CREDENTIAL-SENTINEL'
  let vaultCalls = 0
  const { prisma, state } = makeFake({ subscription: ACTIVE_SUBSCRIPTION, credential: credential() })
  const secretStore = {
    read: async () => null,
    write: async () => undefined,
    remove: async () => { vaultCalls += 1; throw new Error(sentinel) },
  }
  await disconnectSubscription({ prisma, secretStore }, {
    organizationId: ORG_ID, subscriptionId: ACTIVE_SUBSCRIPTION.id, userId: USER_ID,
  })
  assert.equal(state.tombstones.length, 1)
  assert.equal(state.tombstones[0]?.deletedAt, null)
  assert.equal(vaultCalls, 0)
  assert.equal(state.tombstones[0]?.lastError, undefined)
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
    credential: credential() })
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

test('relink retires the actual prior pointer and publishes an independent credential UUID', async () => {
  const store = createInMemorySubscriptionSecretStore()
  await store.write({ name: credential().vaultSecretName, bundle: { accessToken: 'old-private-key' } })
  const { prisma, state } = makeFake({ subscription: ACTIVE_SUBSCRIPTION, credential: credential() })
  const deps = { prisma, secretStore: store }
  const relink = () => linkSubscription(deps, { organizationId: ORG_ID, userId: USER_ID,
    subscriptionId: ACTIVE_SUBSCRIPTION.id, providerKey: 'glm', bundle: { accessToken: 'new-private-key' },
    identity: { providerAccountId: ACTIVE_SUBSCRIPTION.providerAccountId } })
  const linked = await relink()
  assert.equal(linked.created, false)
  assert.equal(linked.subscription.credentialEpoch, ACTIVE_SUBSCRIPTION.credentialEpoch + 1)
  assert.equal(state.tombstones[0]?.subscriptionId, ACTIVE_SUBSCRIPTION.id)
  assert.equal(state.tombstones[0]?.credentialId, CREDENTIAL_ID)
  assert.equal(state.tombstones[0]?.vaultSecretName, credential().vaultSecretName)
  const firstId = String(state.credential?.id)
  const firstName = String(state.credential?.vaultSecretName)
  assert.notEqual(firstId, CREDENTIAL_ID)
  assert.equal(firstName, subscriptionSecretName(ACTIVE_SUBSCRIPTION.id, firstId))
  await relink()
  assert.notEqual(state.credential?.id, firstId)
  assert.equal(state.tombstones.length, 2)
  assert.equal(store.entries.has(credential().vaultSecretName), true)
  assert.equal(store.entries.has(firstName), true)
  assert.ok(state.tombstones.every((row) => row.deletedAt === null
    && row.vaultSecretName !== state.credential?.vaultSecretName))
  assert.equal((await store.read(String(state.credential?.vaultSecretName))).accessToken, 'new-private-key')
})

test('reconnect leaves an older captured retirement address distinct from its new pointer', async () => {
  const store = createInMemorySubscriptionSecretStore()
  const old = credential()
  await store.write({ name: old.vaultSecretName, bundle: { accessToken: 'old-private-key' } })
  const { prisma, state } = makeFake({ subscription: ACTIVE_SUBSCRIPTION, credential: old })
  const deps = { prisma, secretStore: store }
  await disconnectSubscription(deps, { organizationId: ORG_ID,
    subscriptionId: ACTIVE_SUBSCRIPTION.id, userId: USER_ID })
  await linkSubscription(deps, { organizationId: ORG_ID, userId: USER_ID,
    subscriptionId: ACTIVE_SUBSCRIPTION.id, providerKey: 'glm', bundle: { accessToken: 'reconnected-private-key' },
    identity: { providerAccountId: ACTIVE_SUBSCRIPTION.providerAccountId } })
  const currentName = String(state.credential?.vaultSecretName)
  assert.notEqual(currentName, old.vaultSecretName)
  assert.equal(state.tombstones[0]?.vaultSecretName, old.vaultSecretName)
  assert.equal(state.tombstones[0]?.deletedAt, null)
  assert.equal((await store.read(currentName)).accessToken, 'reconnected-private-key')
  assert.equal(state.subscription?.status, 'active')
})

test('replacement during a vault read cannot return the captured old token', async () => {
  const { prisma, state } = makeFake({ subscription: ACTIVE_SUBSCRIPTION, credential: credential() })
  const secretStore = { read: async () => {
    state.credential = credential(randomUUID())
    state.subscription = { ...ACTIVE_SUBSCRIPTION, credentialEpoch: ACTIVE_SUBSCRIPTION.credentialEpoch + 1 }
    return { accessToken: 'OLD-TOKEN-MUST-NOT-RETURN' }
  }, write: async () => assert.fail('Read cannot publish a credential'), remove: async () => undefined }
  await assert.rejects(resolveSubscriptionCredential({ prisma, secretStore }, {
    organizationId: ORG_ID, subscriptionId: ACTIVE_SUBSCRIPTION.id,
  }), { code: 'MODEL_SUBSCRIPTION_CREDENTIAL_MISSING' })
})
