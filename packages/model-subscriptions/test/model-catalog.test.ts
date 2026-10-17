import { beforeEach as beforeTransportTest } from 'node:test'
import { mockPinnedFetch } from '../../runtime/test/mock-pinned-fetch.js'

beforeTransportTest(mockPinnedFetch)

import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { resolveSubscriptionModels,
  readSubscriptionModels,
  recordSubscriptionModelRestriction } from '../src/model-catalog.js'
import { createInMemorySubscriptionSecretStore } from '../src/secret-store.js'
import { requireSubscriptionAdapter, classifyKimiFailure } from '../src/adapters.js'

const fixture = async () => {
  const row = { id: randomUUID(), userId: 'owner', organizationId: 'org', provider: 'kimi', status: 'active', credentialEpoch: 1 }
  const restrictions: Array<{
    subscriptionId: string; epoch: number; model: string; reason: string; contextWindowTokens: number | null
  }> = []
  const membership = { deactivatedAt: null as Date | null }
  const prisma = {
    modelSubscription: { findFirst: async () => row, findUnique: async () => row },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: {
      findFirst: async ({ where }: { where: { deactivatedAt: null } }) =>
        membership.deactivatedAt === where.deactivatedAt ? membership : null,
    },
    modelSubscriptionCredential: { findUnique: async () => ({ vaultSecretName: 'test-bundle' }) },
    modelSubscriptionModelRestriction: {
      findMany: async ({ where }: { where: { epoch: number } }) => restrictions.filter((r) => r.epoch === where.epoch),
      deleteMany: async () => { restrictions.length = 0 },
      upsert: async ({ create }: { create: typeof restrictions[number] }) => { restrictions.push(create) },
    },
  } as unknown as PrismaClient
  const store = createInMemorySubscriptionSecretStore()
  await store.write({ name: 'test-bundle', bundle: { accessToken: 'test-only-key' } })
  let time = 0
  const deps = { prisma, secretStore: store, now: () => new Date(time),
    entitlementDeps: { uoaConfigured: false } }
  const input = { organizationId: 'org', subscriptionId: row.id, expectedOwnerUserId: 'owner' }
  return { row, membership, restrictions, deps, input, advance: () => { time += 300_001 } }
}

test('discovery caches metadata per account/epoch, retries failures and rechecks ownership before a cache hit', async () => {
  const f = await fixture()
  const adapter = requireSubscriptionAdapter('kimi')
  const original = adapter.discoverModels
  let calls = 0
  let fail = false
  adapter.discoverModels = async () => {
    calls++
    if (fail) throw new Error('credential-bearing-provider-text')
    return [{ model: 'k3', displayName: 'Kimi K3', contextWindowTokens: 1_048_576, availability: 'listed' }]
  }
  try {
    assert.equal((await resolveSubscriptionModels(f.deps, f.input)).models[0]?.contextWindowTokens, 1_048_576)
    await resolveSubscriptionModels(f.deps, f.input)
    assert.equal(calls, 1)
    await assert.rejects(resolveSubscriptionModels(f.deps, { ...f.input, expectedOwnerUserId: 'another-user' }))
    f.membership.deactivatedAt = new Date()
    await assert.rejects(resolveSubscriptionModels(f.deps, f.input))
    f.membership.deactivatedAt = null
    f.row.credentialEpoch++
    await resolveSubscriptionModels(f.deps, f.input)
    assert.equal(calls, 2)
    f.advance(); fail = true
    const unread = await readSubscriptionModels(f.deps, f.input)
    assert.equal(unread.source, 'unavailable')
    assert.equal(JSON.stringify(unread).includes('credential-bearing'), false)
    await assert.rejects(resolveSubscriptionModels(f.deps, f.input))
    fail = false
    await resolveSubscriptionModels(f.deps, f.input)
    assert.equal(calls, 5)
  } finally { adapter.discoverModels = original }
})

test('model restrictions do not disable the account and refresh clears only this generation', async () => {
  const f = await fixture()
  const adapter = requireSubscriptionAdapter('kimi')
  const original = adapter.discoverModels
  adapter.discoverModels = async () => [{ model: 'k3', displayName: 'Kimi K3', availability: 'listed' }]
  try {
    await resolveSubscriptionModels(f.deps, f.input)
    await recordSubscriptionModelRestriction(f.deps, { subscriptionId: f.row.id, epoch: 1, model: 'k3' })
    assert.equal(f.row.status, 'active')
    assert.equal((await resolveSubscriptionModels(f.deps, f.input)).models[0]?.availability, 'unavailable')
    await resolveSubscriptionModels(f.deps, { ...f.input, forceRefresh: true })
    assert.equal(f.restrictions.length, 0)
    await recordSubscriptionModelRestriction(f.deps, { subscriptionId: f.row.id, epoch: 0, model: 'k3' })
    assert.equal(f.restrictions.length, 0)
    await recordSubscriptionModelRestriction(f.deps, { subscriptionId: f.row.id, epoch: 1, model: 'k3', contextWindowTokens: 262_144 })
    const model = (await resolveSubscriptionModels(f.deps, f.input)).models[0]
    assert.equal(model?.contextWindowTokens, 262_144)
    assert.equal(model?.availability, 'listed')
  } finally { adapter.discoverModels = original }
})

test('Kimi entitlement failures cannot be mistaken for invalid credentials', () => {
  assert.equal(classifyKimiFailure({ status: 401, body: { error: { code: 'model_access_denied' } } }), 'entitlement')
  assert.equal(classifyKimiFailure({ status: 401, body: { error: { code: 'invalid_api_key' } } }), 'auth')
  assert.equal(classifyKimiFailure({ status: 401 }), 'unknown')
})


test('Grok discovery shares the OAuth inference origin and transport authentication', async () => {
  const original = globalThis.fetch
  const adapter = requireSubscriptionAdapter('grok')
  globalThis.fetch = async (url, init) => {
    assert.equal(url.toString(), `${adapter.transport.baseUrl}/models`)
    assert.equal(new Headers(init?.headers).get('X-XAI-Token-Auth'), 'xai-grok-cli')
    return Response.json({ data: [{ id: 'new-grok-model' }] })
  }
  try {
    assert.equal((await adapter.discoverModels!({ accessToken: 'test-only' }))[0]?.model, 'new-grok-model')
  } finally { globalThis.fetch = original }
})


test('missing credentials return no invented models', async () => {
  const f = await fixture()
  const catalog = await readSubscriptionModels({ ...f.deps, secretStore: null }, f.input)
  assert.equal(catalog.source, 'unavailable')
  assert.deepEqual(catalog.models, [])
  assert.ok(catalog.error)
})

for (const provider of ['kimi', 'grok', 'deepseek', 'glm'] as const) {
  test(`${provider} refresh replaces metadata without retaining removed or empty model lists`, async () => {
    const f = await fixture()
    f.row.provider = provider
    const adapter = requireSubscriptionAdapter(provider)
    const original = adapter.discoverModels
    let rows = [{ model: 'old-model', displayName: 'old-model', availability: 'listed' as const }]
    adapter.discoverModels = async () => rows
    try {
      assert.equal((await resolveSubscriptionModels(f.deps, f.input)).models[0]?.model, 'old-model')
      rows = [{ model: 'future-model-with-dashes', displayName: 'Provider name', availability: 'listed' }]
      assert.equal((await resolveSubscriptionModels(f.deps, f.input)).models[0]?.model, 'old-model')
      const next = await resolveSubscriptionModels(f.deps, { ...f.input, forceRefresh: true })
      assert.deepEqual(next.models, rows)
      rows = []
      f.advance()
      assert.deepEqual((await resolveSubscriptionModels(f.deps, f.input)).models, [])
    } finally { adapter.discoverModels = original }
  })
}


for (const provider of ['kimi', 'grok', 'deepseek', 'glm'] as const) {
  test(`${provider} adapter accepts a future ID and preserves provider metadata`, async () => {
    const original = globalThis.fetch
    globalThis.fetch = async () => Response.json({ data: [{ id: 'future-id-with-dashes', context_length: 524288 }] })
    try {
      assert.deepEqual(await requireSubscriptionAdapter(provider).discoverModels({ accessToken: 'test-only-key' }),
        [{ model: 'future-id-with-dashes', displayName: 'future-id-with-dashes',
          contextWindowTokens: 524288, availability: 'listed' }])
    } finally { globalThis.fetch = original }
  })
}


test('cache-only private draft reads never discover or open credentials and honor epoch and revocation', async () => {
  const f = await fixture(), adapter = requireSubscriptionAdapter('kimi')
  const original = adapter.discoverModels
  let calls = 0
  adapter.discoverModels = async () => {
    calls++
    return [{ model: 'k3', displayName: 'Kimi K3', availability: 'listed' }]
  }
  const metadataOnly = { ...f.deps, secretStore: null }
  try {
    assert.deepEqual((await readSubscriptionModels(metadataOnly, { ...f.input, cacheOnly: true })).models, [])
    assert.equal(calls, 0)
    await resolveSubscriptionModels(f.deps, f.input)
    adapter.discoverModels = async () => { throw new Error('Provider reached from cache-only draft') }
    assert.equal((await resolveSubscriptionModels(metadataOnly, { ...f.input, cacheOnly: true })).models[0]?.model, 'k3')
    f.membership.deactivatedAt = new Date()
    await assert.rejects(resolveSubscriptionModels(metadataOnly, { ...f.input, cacheOnly: true }))
    f.membership.deactivatedAt = null
    f.row.credentialEpoch++
    assert.deepEqual((await resolveSubscriptionModels(metadataOnly, { ...f.input, cacheOnly: true })).models, [])
    f.row.credentialEpoch--
    f.advance()
    assert.deepEqual((await resolveSubscriptionModels(metadataOnly, { ...f.input, cacheOnly: true })).models, [])
    assert.equal(calls, 1)
  } finally { adapter.discoverModels = original }
})
