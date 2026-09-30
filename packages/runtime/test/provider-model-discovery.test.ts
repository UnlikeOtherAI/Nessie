import assert from 'node:assert/strict'
import test from 'node:test'
import { parseProviderModelList, fetchProviderModelList, parseCodexModelList } from '../src/inference/connectors/provider-model-list.js'
import { completeKimiModelList, kimiModelCapacity } from '../src/inference/connectors/kimi-model-catalog.js'
import { createKimiConnector } from '../src/inference/connectors/kimi.js'
import { providerHttpError } from '../src/inference/connectors/connector-invocations.js'

const listing = () => ({ data: [{ id: 'kimi-for-coding', display_name: 'Coding', context_length: 1_048_576 }] })

test('the Kimi catalogue preserves all coding IDs and does not infer omitted-model entitlement', () => {
  const rows = completeKimiModelList(parseProviderModelList(listing()))
  assert.deepEqual(rows.map((row) => row.model), ['k3', 'k3-256k', 'kimi-for-coding', 'kimi-for-coding-highspeed'])
  assert.equal(rows[0]?.availability, 'unverified')
  assert.equal(rows[0]?.contextWindowTokens, undefined)
  assert.equal(kimiModelCapacity(rows[0]!).maxInputTokens, 262_144)
  assert.equal(rows[2]?.availability, 'listed')
  assert.equal(rows[2]?.contextWindowTokens, 1_048_576)
  assert.equal(rows[2]?.displayName, 'Kimi for Coding')
  assert.deepEqual(completeKimiModelList([]), [])
})

test('model listing rejects malformed capacities and does not fabricate unknown limits', () => {
  for (const value of [null, {}, { data: {} }, { data: [{ id: '' }] },
    { data: [{ id: 'x', context_length: -1 }] }, { data: [{ id: 'x', max_output_tokens: '100' }] }]) {
    assert.throws(() => parseProviderModelList(value), /malformed/)
  }
  assert.deepEqual(parseProviderModelList({ data: [{ id: 'new-model' }] }), [{
    model: 'new-model', displayName: 'new-model', availability: 'listed',
  }])
})

test('metadata uses pinned safe fetch with no redirect following or credential-bearing diagnostics', async () => {
  const original = globalThis.fetch
  const urls: string[] = []
  globalThis.fetch = async (url, init) => {
    urls.push(url.toString())
    assert.equal(init?.redirect, 'manual')
    return new Response('', { status: 302, headers: { location: 'https://example.com/steal' } })
  }
  try {
    await assert.rejects(fetchProviderModelList({
      url: 'https://api.kimi.com/coding/v1/models', headers: { 'x-api-key': 'test-only-key' }, provider: 'kimi',
    }), /temporarily unavailable/)
    assert.equal(urls.length, 1)
  } finally { globalThis.fetch = original }
})

test('Kimi lists once and resolves K3 capacities without routing it to the coding alias', async () => {
  const original = globalThis.fetch
  const requests: Record<string, unknown>[] = []
  let lookups = 0
  globalThis.fetch = async (url, init) => {
    if (url.toString().endsWith('/models')) { lookups++; return Response.json(listing()) }
    requests.push(JSON.parse(String(init?.body)))
    return Response.json({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: {} })
  }
  try {
    const connector = createKimiConnector({ provider: 'kimi', apiKey: 'test-only-key' })
    const rows = await connector.listModels()
    assert.equal(lookups, 1)
    assert.equal(rows.find((row) => row.model === 'k3')?.maxInputTokens, 262_144)
    assert.equal(rows.find((row) => row.model === 'k3')?.source, 'static')
    await connector.invoke({ model: 'k3', maxOutputTokens: 262_144,
      messages: [{ role: 'user', content: 'hello' }], requestId: 'k3-direct' })
    assert.equal(requests[0]?.model, 'k3')
    assert.deepEqual(requests[0]?.thinking, { type: 'enabled' })
    assert.equal(requests[0]?.reasoning_effort, 'low')
  } finally { globalThis.fetch = original }
})

test('Kimi normalizes documented model restrictions separately from invalid credentials', async () => {
  for (const [message, code] of [
    ['Your current subscription does not have access to k3. Upgrade.', 'model_access_denied'],
    ['Your current plan supports only k3 up to 256K context.', 'model_context_restricted'],
    ['The API Key appears to be invalid or may have expired.', 'invalid_api_key'],
  ]) {
    const error = await providerHttpError({ provider: 'kimi', operation: 'chat',
      response: Response.json({ error: { message, type: 'authentication_error' } }, { status: 401 }) })
    assert.equal(error.providerCode, code)
  }
})


test('Codex native account metadata exposes visible models and their reported standard context', () => {
  const rows = parseCodexModelList({ models: [
    { slug: 'codex-current', display_name: 'Current Codex', visibility: 'list', context_window: 262144 },
    { slug: 'retired', display_name: 'Retired', visibility: 'hide', context_window: null },
  ] })
  assert.deepEqual(rows, [{ model: 'codex-current', displayName: 'Current Codex',
    availability: 'listed', contextWindowTokens: 262144 }])
  assert.throws(() => parseCodexModelList({ models: [{ slug: 'x', visibility: 'list' }] }), /malformed/)
})


test('metadata bounds response bytes and never exposes malformed provider text', async () => {
  const original = globalThis.fetch
  try {
    for (const text of ['credential-bearing-text', 'x'.repeat(1048577)]) {
      globalThis.fetch = async () => new Response(text)
      await assert.rejects(fetchProviderModelList({
        url: 'https://api.kimi.com/coding/v1/models', headers: { 'x-api-key': 'test-only-key' }, provider: 'kimi',
      }), (error: unknown) => error instanceof Error && !error.message.includes('credential-bearing-text'))
    }
  } finally { globalThis.fetch = original }
})
