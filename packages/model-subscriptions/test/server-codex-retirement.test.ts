import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import {
  createCodexDeviceFlow, deviceFlowForAdapter, listSubscriptionAdapters,
  linkSubscription, resolveSubscriptionCredential, resolveSubscriptionModels,
  reconcileRetiredServerCodex, subscriptionProviderDisplayName,
} from '../src/index.js'

const retiredError = { code: 'MODEL_SUBSCRIPTION_PROVIDER_RETIRED' }

test('every legacy Codex entrypoint rejects before credential resolution or network', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('must not reach network') }
  const row = { provider: 'openai_codex', status: 'active', userId: 'owner', organizationId: 'org', id: 'legacy' }
  const prisma = { modelSubscription: { findFirst: async () => row } } as unknown as PrismaClient
  const store = { read: async () => { throw new Error('must not read vault') },
    write: async () => { throw new Error('must not write vault') }, remove: async () => undefined }
  const deps = { prisma, secretStore: store }
  const input = { organizationId: 'org', subscriptionId: 'legacy', expectedOwnerUserId: 'owner' }
  try {
    assert.throws(() => deviceFlowForAdapter('openai_codex'), retiredError)
    await assert.rejects(createCodexDeviceFlow().start(), retiredError)
    await assert.rejects(createCodexDeviceFlow().poll({ deviceAuthId: 'old-grant', userCode: 'old-code' }), retiredError)
    await assert.rejects(resolveSubscriptionCredential(deps, input), retiredError)
    await assert.rejects(resolveSubscriptionCredential({ ...deps, secretStore: null }, input), retiredError)
    await assert.rejects(resolveSubscriptionModels(deps, input), retiredError)
    await assert.rejects(linkSubscription(deps, { organizationId: 'org', userId: 'owner',
      providerKey: 'openai_codex', bundle: { accessToken: 'test-only' } }), retiredError)
    row.status = 'disconnected'
    await assert.rejects(resolveSubscriptionCredential(deps, input), retiredError)
    assert.ok(subscriptionProviderDisplayName(row.provider)?.includes('computer'))
    assert.deepEqual(listSubscriptionAdapters().map((a) => a.key).sort(), ['deepseek', 'glm', 'grok', 'kimi'])
  } finally { globalThis.fetch = original }
})

test('cleanup failure stays durable and blocks admission; retry deletes without reviving authority', async () => {
  const row = { id: 'legacy', provider: 'openai_codex', status: 'disconnected', refreshClaimedAt: null,
    organizationId: 'org', userId: 'owner' }
  const tombstone = { id: 'tombstone', vaultSecretName: 'model-subscription-legacy', deletedAt: null as Date | null,
    attempts: 0, lastError: null as string | null }
  const prisma = {
    modelSubscription: { findMany: async () => [row] },
    modelSubscriptionAuthState: { findMany: async () => [] },
    modelSubscriptionCredential: { count: async () => 0 },
    modelSubscriptionVaultTombstone: { findMany: async () => [tombstone],
      update: async ({ data }: {
        data: { deletedAt?: Date; lastError?: string | null; attempts?: { increment: number } }
      }) => {
        if (data.attempts) tombstone.attempts += data.attempts.increment
        if (data.deletedAt) tombstone.deletedAt = data.deletedAt
        tombstone.lastError = data.lastError ?? null
      } },
  } as unknown as PrismaClient
  let fail = true
  const store = { read: async () => { throw new Error('never read a retired credential') }, write: async () => undefined,
    remove: async () => { if (fail) throw new Error('secret-bearing provider error') } }
  const deps = { prisma, secretStore: store }
  await assert.rejects(reconcileRetiredServerCodex(deps), /keep admission closed/)
  assert.equal(tombstone.deletedAt, null)
  assert.equal(tombstone.attempts, 1)
  assert.ok(!tombstone.lastError?.includes('secret-bearing'))
  assert.equal(row.status, 'disconnected')
  fail = false
  assert.deepEqual(await reconcileRetiredServerCodex(deps), { deleted: 1 })
  assert.deepEqual(await reconcileRetiredServerCodex(deps), { deleted: 0 })
  assert.deepEqual(await reconcileRetiredServerCodex({ ...deps, secretStore: null }), { deleted: 0 })
  row.status = 'active'
  await assert.rejects(reconcileRetiredServerCodex(deps), /retirement is incomplete/)
})
