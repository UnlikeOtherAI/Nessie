import { usePinnedHttpFixture } from './pinned-http-fixture.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { parseProviderModelList, fetchProviderModelList, parseCodexModelList } from '../src/inference/connectors/provider-model-list.js'
import { fetchKimiModelList, kimiModelCapacity } from '../src/inference/connectors/kimi-model-catalog.js'
import { createKimiConnector } from '../src/inference/connectors/kimi.js'
import { providerHttpError } from '../src/inference/connectors/connector-invocations.js'

const listing = () => ({ data: [{ id: 'kimi-for-coding', display_name: 'Coding', context_length: 1_048_576 }] })

test('Kimi discovery follows provider additions, removals, aliases and capacities without fixed metadata', async (t) => {
  await usePinnedHttpFixture(t, (url, init) => globalThis.fetch(url, init))
  const original = globalThis.fetch
  let body: unknown = listing()
  globalThis.fetch = async () => Response.json(body)
  try {
    const discover = () => fetchKimiModelList('https://api.kimi.com/coding', { 'x-api-key': 'test-only-key' })
    const first = await discover()
    assert.deepEqual(first, [{ model: 'kimi-for-coding', displayName: 'Coding',
      availability: 'listed', contextWindowTokens: 1_048_576 }])
    body = { data: [
      { id: 'kimi-for-coding', display_name: 'Future Coding', description: 'Provider replacement', context_length: 524288 },
      { id: 'future-model-with-dashes' },
    ] }
    const next = await discover()
    assert.equal(next[0]?.displayName, 'Future Coding')
    assert.equal(next[0]?.description, 'Provider replacement')
    assert.equal(next[0]?.contextWindowTokens, 524288)
    assert.equal(next[1]?.displayName, 'future-model-with-dashes')
    assert.equal(kimiModelCapacity(next[1]!).maxInputTokens, 262144)
    body = { data: [{ id: 'future-model-with-dashes' }] }
    assert.deepEqual((await discover()).map((row) => row.model), ['future-model-with-dashes'])
    body = { data: [] }
    assert.deepEqual(await discover(), [])
  } finally { globalThis.fetch = original }
})

test('model listing rejects malformed capacities and does not fabricate unknown limits', () => {
  for (const value of [null, {}, { data: {} }, { data: [{ id: '' }] },
    { data: [{ id: 'x', context_length: -1 }] }, { data: [{ id: 'x', max_output_tokens: '100' }] }]) {
    assert.throws(() => parseProviderModelList(value), /malformed/)
  }
  for (const display_name of [undefined, null, '', '   ']) {
    assert.deepEqual(parseProviderModelList({ data: [{ id: 'new-model', display_name, description: null }] }), [{
      model: 'new-model', displayName: 'new-model', availability: 'listed',
    }])
  }
})

test('metadata uses pinned safe fetch with no redirect following or credential-bearing diagnostics', async (t) => {
  await usePinnedHttpFixture(t, (url, init) => globalThis.fetch(url, init))
  const original = globalThis.fetch
  const urls: string[] = []
  globalThis.fetch = async (url) => {
    urls.push(url.toString())
    return new Response('', { status: 302, headers: { location: 'https://example.com/steal' } })
  }
  try {
    await assert.rejects(fetchProviderModelList({
      url: 'https://api.kimi.com/coding/v1/models', headers: { 'x-api-key': 'test-only-key' }, provider: 'kimi',
    }), /temporarily unavailable/)
    assert.equal(urls.length, 1)
  } finally { globalThis.fetch = original }
})

test('Kimi lists once and resolves K3 capacities without routing it to the coding alias', async (t) => {
  await usePinnedHttpFixture(t, (url, init) => globalThis.fetch(url, init))
  const original = globalThis.fetch
  const requests: Record<string, unknown>[] = []
  let lookups = 0
  globalThis.fetch = async (url, init) => {
    if (url.toString().endsWith('/models')) {
      lookups++; return Response.json({ data: [{ id: 'k3' }] })
    }
    requests.push(JSON.parse(String(init?.body)))
    return Response.json({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: {} })
  }
  try {
    const connector = createKimiConnector({ provider: 'kimi', apiKey: 'test-only-key' })
    const rows = await connector.listModels()
    assert.equal(lookups, 1)
    assert.equal(rows.find((row) => row.model === 'k3')?.maxInputTokens, 262_144)
    assert.equal(rows.find((row) => row.model === 'k3')?.source, 'live')
    await connector.invoke({ model: 'k3', maxOutputTokens: 262_144, reasoningEffort: 'high',
      messages: [{ role: 'user', content: 'hello' }], requestId: 'k3-direct' })
    assert.equal(requests[0]?.model, 'k3')
    assert.deepEqual(requests[0]?.thinking, { type: 'enabled' })
    assert.equal(requests[0]?.reasoning_effort, 'high', 'non-streaming invocation preserves the selected effort')
    await connector.invoke({ model: 'k3', maxOutputTokens: 262_144, reasoningEffort: 'none',
      messages: [{ role: 'user', content: 'hello' }], requestId: 'k3-minimum' })
    assert.equal(requests[1]?.model, 'k3')
    assert.deepEqual(requests[1]?.thinking, { type: 'enabled' })
    assert.equal(requests[1]?.reasoning_effort, 'low', 'the supported floor must not silently switch models')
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
  assert.deepEqual(parseCodexModelList({ models: [{ slug: 'future-codex-id', visibility: 'list' }] }),
    [{ model: 'future-codex-id', displayName: 'future-codex-id', availability: 'listed' }])
})


test('metadata bounds response bytes and never exposes malformed provider text', async (t) => {
  await usePinnedHttpFixture(t, (url, init) => globalThis.fetch(url, init))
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
