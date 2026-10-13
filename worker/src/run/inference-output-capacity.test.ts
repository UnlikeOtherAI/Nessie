import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import { createStageInferenceService, resolveProviderOutputCapacity, resolveRunOutputCapacity, resolveStageOutputTokens } from './inference-output-capacity.js'
import { beforeEach as beforeInferenceTest } from 'node:test'
import { routeInferenceTo } from './inference-transport.fixture.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(routeInferenceTo(() => globalThis.fetch))

const config = { apiKey: 'fixture', baseUrl: 'https://ledger.unlikeotherai.com/v1/deepseek',
  model: 'deepseek-v4-flash', providerKey: 'deepseek' }

test('hosted capacity uses the exact service/model and remains unknown for missing or malformed values', async (t) => {
  const fetch = globalThis.fetch
  t.after(() => { globalThis.fetch = fetch })
  for (const value of [393_216, undefined, -1, 2.5, '393216']) {
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), 'https://ledger.unlikeotherai.com/v1/models')
      assert.equal(new Headers(init?.headers).get('x-fixture-principal'), 'requester')
      return Response.json({ data: [
        { id: config.model, kind: 'service', service: { id: 'other', name: 'Other' }, max_output_tokens: 999 },
        { id: 'other-model', kind: 'service', service: { id: 'deepseek', name: 'DeepSeek' }, max_output_tokens: 888 },
        { id: config.model, kind: 'service', service: { id: 'deepseek', name: 'DeepSeek' }, max_output_tokens: value },
      ] })
    }
    const capacity = await resolveProviderOutputCapacity({ config, capabilityMaxOutputTokens: 777,
      requestHeaders: { 'x-fixture-principal': 'requester' } })
    assert.equal(capacity.maxOutputTokens, value === 393_216 ? value : undefined)
  }
})

test('carried capacity rejects route substitution and performs no second catalogue request', async (t) => {
  const fetch = globalThis.fetch
  t.after(() => { globalThis.fetch = fetch })
  globalThis.fetch = async () => { throw new Error('unexpected catalogue request') }
  const admitted = { provider: 'deepseek', model: config.model, baseUrl: config.baseUrl, maxOutputTokens: 393_216 }
  assert.equal(await resolveProviderOutputCapacity({ config, admitted }), admitted)
  for (const changed of [{ ...config, model: 'other' }, { ...config, providerKey: 'other' },
    { ...config, baseUrl: 'https://other.example/v1' }]) {
    await assert.rejects(resolveProviderOutputCapacity({ config: changed, admitted }), /does not match/)
  }
  assert.equal(resolveStageOutputTokens({ capabilityMaxOutputTokens: admitted.maxOutputTokens,
    requestedMaxOutputTokens: 12_000 }), 12_000, 'transport never expands a root reservation')
})

test('direct and personal routes use their own native capacity, without a Ledger lookup', async (t) => {
  const fetch = globalThis.fetch
  t.after(() => { globalThis.fetch = fetch })
  globalThis.fetch = async () => { throw new Error('unexpected Ledger request') }
  const capacity = await resolveProviderOutputCapacity({
    config: { ...config, providerKey: 'kimi', baseUrl: 'https://api.kimi.com/coding' },
    capabilityMaxOutputTokens: 32_000,
  })
  assert.equal(capacity.maxOutputTokens, 32_000)
  assert.equal(resolveStageOutputTokens({ capabilityMaxOutputTokens: capacity.maxOutputTokens,
    requiresProviderOutputLimit: true }), 32_000)
  assert.equal(resolveStageOutputTokens({ capabilityMaxOutputTokens: capacity.maxOutputTokens }), undefined)
})


test('native Kimi metadata is discovered once per call and never shared across calls', async (t) => {
  const transport = createRequire(import.meta.resolve('@nessie/runtime'))('undici') as { fetch: typeof fetch }
  t.mock.method(transport, 'fetch', (url: URL, init?: RequestInit) => globalThis.fetch(url, init))
  const fetch = globalThis.fetch
  t.after(() => { globalThis.fetch = fetch })
  let lookups = 0
  globalThis.fetch = async (url) => {
    assert.equal(String(url), 'https://api.kimi.com/coding/v1/models')
    lookups++
    return Response.json({ data: [{ id: 'kimi-for-coding', max_output_tokens: 32_000 }] })
  }
  const native = { apiKey: 'fixture', baseUrl: 'https://api.kimi.com/coding',
    model: 'kimi-for-coding', providerKey: 'kimi' }
  const prisma = { $queryRaw: async () => [] } as unknown as PrismaClient
  const input = { modelConfig: { provider: 'kimi', apiKey: native.apiKey, baseUrl: native.baseUrl } as ModelConfig,
    organizationId: 'fixture', providerKey: 'kimi', requestedModel: native.model }
  const admitted = await resolveRunOutputCapacity(prisma, input)
  assert.equal(admitted.maxOutputTokens, 32_000)
  assert.equal(lookups, 1)
  const stage = createStageInferenceService(native, admitted)
  assert.equal((await stage.service.getCapabilities(native.model)).effectiveSnapshot.maxOutputTokens, 32_000)
  assert.equal(lookups, 1, 'stage feature resolution reuses that physical call’s discovery')
  await resolveRunOutputCapacity(prisma, input)
  assert.equal(lookups, 2, 'another physical call requires fresh account-specific evidence')
  assert.throws(() => createStageInferenceService({ ...native, baseUrl: 'https://other.example' }, admitted), /does not match/)
})
