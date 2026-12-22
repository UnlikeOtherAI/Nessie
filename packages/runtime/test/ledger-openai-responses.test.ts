import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'

import { createInferenceService } from '../src/inference/service.js'
import type { ModelProviderConfig, ProviderStreamEvent } from '../src/inference/types.js'
import { mockInferenceTransport } from './mock-inference-transport.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeEach(mockInferenceTransport)

const ledgerOpenAi: ModelProviderConfig = {
  apiKey: 'ledger-proxy',
  baseUrl: 'https://ledger.unlikeotherai.com/v1/deepseek',
  provider: 'openai',
  serviceId: 'openai',
}

type Captured = { body: Record<string, unknown>; headers: Headers; url: string }

const capture = (t: { mock: { method: typeof test.mock.method } }, reply: () => Response): Captured[] => {
  const calls: Captured[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
    calls.push({ body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      headers: new Headers(init?.headers), url: input.toString() })
    return reply()
  })
  return calls
}

// gpt-6.1-sol refuses function tools on chat/completions ("use /v1/responses"),
// so an agent turn on Ledger's OpenAI service is a Responses call.
test('OpenAI through Ledger streams agent turns, tools included, over Responses', async (t) => {
  const events = [
    { type: 'response.reasoning_summary_text.delta', delta: 'Need the weather.' },
    { type: 'response.output_item.added', output_index: 0,
      item: { type: 'function_call', id: 'fc-1', call_id: 'call-1', name: 'get_weather', arguments: '' } },
    { type: 'response.function_call_arguments.delta', item_id: 'fc-1', output_index: 0, delta: '{"city":"Prague"}' },
    { type: 'response.completed', response: { status: 'completed', output: [
      { type: 'function_call', call_id: 'call-1', name: 'get_weather', arguments: '{"city":"Prague"}' },
    ], usage: { input_tokens: 120, input_tokens_details: { cached_tokens: 20 }, output_tokens: 9 } } },
  ]
  const calls = capture(t, () => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
    { headers: { 'Content-Type': 'text/event-stream' } }))
  const service = createInferenceService(ledgerOpenAi)
  const stream = service.stream!({
    messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Weather in Prague?' }],
    model: 'gpt-6.1-sol',
    reasoningEffort: 'medium',
    requestHeaders: { 'X-Nessie-Context': 'signed-context' },
    requestId: 'ledger-openai-1',
    tools: [{ toolName: 'get_weather', description: 'Current weather',
      inputSchema: { type: 'object', properties: { city: { type: 'string' }, units: { type: 'string' } },
        required: ['city'] } }],
  })
  const seen: ProviderStreamEvent[] = []
  let next = await stream.next()
  while (!next.done) { seen.push(next.value); next = await stream.next() }
  service.close()

  assert.equal(calls.length, 1)
  const [call] = calls
  assert.equal(call?.url, 'https://ledger.unlikeotherai.com/v1/openai/responses')
  assert.equal(call?.headers.get('authorization'), 'Bearer ledger-proxy')
  assert.equal(call?.headers.get('x-nessie-context'), 'signed-context')
  assert.equal(call?.body.model, 'gpt-6.1-sol')
  assert.equal(call?.body.instructions, 'Be brief.')
  assert.deepEqual(call?.body.input, [{ role: 'user', content: [{ type: 'input_text', text: 'Weather in Prague?' }] }])
  assert.equal(call?.body.store, false)
  assert.equal(call?.body.stream, true)
  assert.deepEqual(call?.body.reasoning, { effort: 'medium', summary: 'auto' })
  // Without `strict: false` OpenAI makes `units` required too, and the model
  // fills it with a placeholder the tool takes as a real argument.
  assert.deepEqual(call?.body.tools, [{ type: 'function', name: 'get_weather', description: 'Current weather',
    parameters: { type: 'object', properties: { city: { type: 'string' }, units: { type: 'string' } },
      required: ['city'] }, strict: false }])
  assert.equal(call?.body.messages, undefined)
  assert.ok(seen.some((event) => event.type === 'reasoning_text.delta'))
  assert.deepEqual(next.value.toolCalls.map((toolCall) => [toolCall.toolName, toolCall.arguments]),
    [['get_weather', { city: 'Prague' }]])
  assert.equal(next.value.provider, 'openai')
  assert.equal(next.value.invocations[0]?.usage.inputTokens, 100)
  assert.equal(next.value.invocations[0]?.usage.cachedInputTokens, 20)
})

test('OpenAI JSON mode includes the format in input even when only the system prompt asks for JSON', async (t) => {
  const calls = capture(t, () => Response.json({ status: 'completed', output: [
    { type: 'message', content: [{ type: 'output_text', text: '{"ok":true}' }] },
  ], usage: { input_tokens: 5, output_tokens: 4 } }))
  const service = createInferenceService(ledgerOpenAi)
  const digest = JSON.stringify({ latestRequest: 'Zkontroluj návrh.', proposedFinalAnswer: 'Hotovo.' })
  const result = await service.run({ messages: [
    { role: 'system', content: 'Return the review as JSON.' }, { role: 'user', content: digest },
  ], model: 'gpt-6-luna', responseFormat: { type: 'json_object' } })
  service.close()
  assert.equal(calls[0]?.url, 'https://ledger.unlikeotherai.com/v1/openai/responses')
  assert.deepEqual(calls[0]?.body.text, { format: { type: 'json_object' } })
  assert.equal(calls[0]?.body.instructions, 'Return the review as JSON.')
  assert.deepEqual(calls[0]?.body.input, [
    { role: 'developer', content: [{ type: 'input_text', text: 'Return a JSON object.' }] },
    { role: 'user', content: [{ type: 'input_text', text: digest }] },
  ])
  assert.equal(result.outputText, '{"ok":true}')
})

test('raw chat bodies and other Ledger services keep chat/completions', async (t) => {
  const calls = capture(t, () => new Response('{}'))
  for (const config of [ledgerOpenAi,
    { ...ledgerOpenAi, provider: 'openai-compatible' as const, serviceId: 'minimax' }]) {
    const service = createInferenceService(config)
    await service.fetchCompletion({ messages: [] })
    service.close()
  }
  assert.deepEqual(calls.map((call) => call.url), [
    'https://ledger.unlikeotherai.com/v1/openai/chat/completions',
    'https://ledger.unlikeotherai.com/v1/minimax/chat/completions',
  ])
})
