import assert from 'node:assert/strict'
import test from 'node:test'

import { createCodexConnector } from '../src/inference/connectors/codex.js'
import type { ProviderInvocationRequest } from '../src/inference/types.js'

/**
 * The Codex subscription lane carries the layout's cache key the way the Chat
 * Completions connector does, and keeps the backend from retaining the
 * transcript while it does.
 */

const capture = async (request: ProviderInvocationRequest): Promise<Record<string, unknown>> => {
  let body: Record<string, unknown> | undefined
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    body = JSON.parse(String(init?.body)) as Record<string, unknown>
    return new Response(JSON.stringify({
      output: [{ type: 'message', content: [{ type: 'output_text', text: 'ok' }] }],
      status: 'completed',
      usage: { input_tokens: 1, output_tokens: 1 },
    }))
  }) as typeof fetch
  try {
    await createCodexConnector({ apiKey: 'grant', provider: 'codex-subscription' }).invoke(request)
  } finally {
    globalThis.fetch = originalFetch
  }
  assert.ok(body, 'the request reached the wire')
  return body
}

const base: ProviderInvocationRequest = {
  messages: [{ role: 'system', content: 'anchor' }, { role: 'user', content: 'hi' }],
  model: 'gpt-5-codex',
  requestId: 'req-1',
}

test('a request with a cache key sends prompt_cache_key and still never stores the conversation', async () => {
  const body = await capture({ ...base, promptCacheKey: 'layout-key' })
  assert.equal(body.prompt_cache_key, 'layout-key')
  assert.equal(body.store, false)
})

test('a request without a cache key sends none', async () => {
  const body = await capture(base)
  assert.equal('prompt_cache_key' in body, false)
})
