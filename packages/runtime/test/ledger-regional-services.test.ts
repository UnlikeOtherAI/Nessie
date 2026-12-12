import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'

import { ledgerAgentEndpoint } from '../src/inference/connectors/ledger-openai.js'
import { createInferenceService } from '../src/inference/service.js'
import type { ModelProviderConfig } from '../src/inference/types.js'
import { mockInferenceTransport } from './mock-inference-transport.js'

beforeEach(mockInferenceTransport)

// What a run on a level in a region builds: Ledger's base URL, the region-locked
// service id, and no compiled provider of its own (`resolveRuntimeProvider`
// knows none of these ids, so the run is `openai-compatible`).
const regional = (serviceId: string): ModelProviderConfig => ({
  apiKey: 'ledger-proxy',
  baseUrl: 'https://ledger.unlikeotherai.com/v1/deepseek',
  provider: 'openai-compatible',
  serviceId,
})

const firstUrl = async (
  t: { mock: { method: typeof test.mock.method } },
  config: ModelProviderConfig,
  model: string,
): Promise<string | undefined> => {
  const urls: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    urls.push(input.toString())
    return new Response(JSON.stringify({ error: { message: 'stop here' } }), {
      headers: { 'Content-Type': 'application/json' }, status: 400,
    })
  })
  const service = createInferenceService(config)
  await service.run({ messages: [{ role: 'user', content: 'Hi' }], model, requestId: `regional-${config.serviceId}` })
    .catch(() => undefined)
  service.close()
  return urls[0]
}

test('a region-locked service speaks its base vendor\'s protocol; any other id speaks chat', () => {
  assert.equal(ledgerAgentEndpoint('openai-us'), 'responses')
  assert.equal(ledgerAgentEndpoint('openai-eu'), 'responses')
  assert.equal(ledgerAgentEndpoint('anthropic-us'), 'messages')
  assert.equal(ledgerAgentEndpoint('bedrock-eu'), 'messages')
  // An id is matched exactly, never by its prefix.
  assert.equal(ledgerAgentEndpoint('openai-europe'), 'chat/completions')
  assert.equal(ledgerAgentEndpoint('bedrock'), 'chat/completions')
  assert.equal(ledgerAgentEndpoint('mistral'), 'chat/completions')
})

test('OpenAI in a region runs on Ledger\'s Responses endpoint for that service', async (t) => {
  assert.equal(await firstUrl(t, regional('openai-eu'), 'gpt-6.1-terra'),
    'https://ledger.unlikeotherai.com/v1/openai-eu/responses')
  assert.equal(await firstUrl(t, regional('openai-us'), 'gpt-6.1-sol'),
    'https://ledger.unlikeotherai.com/v1/openai-us/responses')
})

test('Claude in a region runs on Ledger\'s Messages endpoint for that service', async (t) => {
  assert.equal(await firstUrl(t, regional('bedrock-eu'), 'claude-opus-5-5'),
    'https://ledger.unlikeotherai.com/v1/bedrock-eu/messages')
  assert.equal(await firstUrl(t, regional('anthropic-us'), 'claude-haiku-5-5'),
    'https://ledger.unlikeotherai.com/v1/anthropic-us/messages')
})
