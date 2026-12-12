import { mockPinnedFetch } from './mock-pinned-fetch.js'
import assert from 'node:assert/strict'
import dns from 'node:dns/promises'
import { syncBuiltinESMExports } from 'node:module'
import { test } from 'node:test'
import { createConnectorRegistry } from '../src/inference/connectors/registry.js'
import type { ProviderStreamEvent } from '../src/inference/types.js'
import { beforeEach as beforeInferenceTest } from 'node:test'
import { mockInferenceTransport } from './mock-inference-transport.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(mockInferenceTransport)

test('Grok streams Responses reasoning and text and replays tool results with its own bearer', async (t) => {
  mockPinnedFetch(t)
  t.mock.method(dns, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }])
  syncBuiltinESMExports()
  const connector = createConnectorRegistry().getConfigured({
    provider: 'grok-subscription', apiKey: 'oauth-access',
    extraHeaders: { 'X-XAI-Token-Auth': 'xai-grok-cli' },
  })
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(String(url), 'https://api.x.ai/v1/responses')
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer oauth-access')
    assert.equal(new Headers(init.headers).get('x-xai-token-auth'), 'xai-grok-cli')
    const body = JSON.parse(String(init.body))
    assert.equal(body.store, false)
    assert.equal(body.stream, true)
    assert.deepEqual(body.reasoning, { effort: 'high' })
    assert.deepEqual(body.input.slice(-2), [
      { type: 'function_call', call_id: 'probe-1', name: 'probe', arguments: '{}' },
      { type: 'function_call_output', call_id: 'probe-1', output: '42' },
    ])
    const events = [
      { type: 'response.reasoning_text.delta', delta: 'Checked.' },
      { type: 'response.output_text.delta', delta: '42 bytes.' },
      { type: 'response.completed', response: { status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: '42 bytes.' }] }],
        usage: { input_tokens: 100, output_tokens: 10 } } },
    ]
    return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''))
  })
  try {
    const stream = connector.stream!({
      requestId: 'grok-test', reasoningEffort: 'high', messages: [
        { role: 'user', content: 'Measure.' },
        { role: 'assistant', content: '', toolCalls: [
          { toolCallId: 'probe-1', toolName: 'probe', arguments: {} },
        ] },
        { role: 'tool', toolCallId: 'probe-1', content: '42' },
      ],
    })
    const events: ProviderStreamEvent[] = []
    let next = await stream.next()
    while (!next.done) { events.push(next.value); next = await stream.next() }
    assert.ok(events.some((event) => event.type === 'reasoning_text.delta'))
    assert.ok(events.some((event) => event.type === 'output_text.delta'))
    assert.equal(next.value.outputText, '42 bytes.')
    assert.equal(next.value.invocation.provider, 'grok-subscription')
  } finally {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
})

test('Grok entitlement refusal stays a personal-provider failure', async (t) => {
  mockPinnedFetch(t)
  t.mock.method(dns, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }])
  syncBuiltinESMExports()
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    error: { code: 'permission_denied', message: 'Subscription is not eligible.' },
  }), { status: 403 }))
  try {
    const connector = createConnectorRegistry().getConfigured({
      provider: 'grok-subscription', apiKey: 'oauth-access',
    })
    await assert.rejects(connector.invoke({ requestId: 'refusal', messages: [] }), (error: unknown) => {
      const failure = error as { statusCode: number; creditRefusal?: unknown; invocation: { provider: string } }
      assert.equal(failure.statusCode, 403)
      assert.equal(failure.creditRefusal, undefined)
      assert.equal(failure.invocation.provider, 'grok-subscription')
      return true
    })
  } finally {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
})
