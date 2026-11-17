import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'

import { ledgerAgentEndpoint } from '../src/inference/connectors/ledger-openai.js'
import { createInferenceService } from '../src/inference/service.js'
import type { ProviderWireReceipt } from '../src/inference/connectors/provider-wire.js'
import type { ModelProviderConfig, ProviderStreamEvent } from '../src/inference/types.js'
import { mockInferenceTransport } from './mock-inference-transport.js'

beforeEach(mockInferenceTransport)

// What a run on a Claude level builds: Ledger's base URL, the `anthropic`
// service id, and no compiled provider of its own.
const ledgerClaude: ModelProviderConfig = {
  apiKey: 'ledger-proxy',
  baseUrl: 'https://ledger.unlikeotherai.com/v1/deepseek',
  provider: 'openai-compatible',
  serviceId: 'anthropic',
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

const sse = (events: unknown[]) => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
  { headers: { 'Content-Type': 'text/event-stream' } })

test('Ledger\'s anthropic service takes agent turns on Messages', () => {
  assert.equal(ledgerAgentEndpoint('anthropic'), 'messages')
  assert.equal(ledgerAgentEndpoint('openai'), 'responses')
  assert.equal(ledgerAgentEndpoint('deepseek'), 'chat/completions')
})

test('a Claude turn goes to Ledger as Messages, with effort, a forced choice made auto, and no replayed thinking', async (t) => {
  const calls = capture(t, () => sse([
    { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', content: [], model: 'claude-haiku-5-5',
      usage: { input_tokens: 40, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu_1', name: 'get_weather', input: {} } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"city":"Prague"}' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 12 } },
    { type: 'message_stop' },
  ]))
  const service = createInferenceService(ledgerClaude)
  const stream = service.stream!({
    messages: [
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Weather in Prague?' },
      { role: 'assistant', content: 'Checking.', reasoning: 'The user wants weather.' },
      { role: 'user', content: 'Go on.' },
    ],
    model: 'claude-haiku-5-5',
    reasoningEffort: 'xhigh',
    requestHeaders: { 'X-Nessie-Context': 'signed-context' },
    requestId: 'ledger-claude-1',
    temperature: 0.2,
    toolChoice: 'required',
    tools: [{ toolName: 'get_weather', description: 'Current weather',
      inputSchema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } }],
  })
  const seen: ProviderStreamEvent[] = []
  let next = await stream.next()
  while (!next.done) { seen.push(next.value); next = await stream.next() }
  service.close()

  assert.equal(calls.length, 1)
  const [call] = calls
  assert.equal(call?.url, 'https://ledger.unlikeotherai.com/v1/anthropic/messages')
  assert.equal(call?.headers.get('authorization'), 'Bearer ledger-proxy')
  assert.equal(call?.headers.get('anthropic-version'), '2023-06-01')
  assert.equal(call?.headers.get('x-nessie-context'), 'signed-context')
  assert.equal(call?.body.model, 'claude-haiku-5-5')
  assert.equal(call?.body.stream, true)
  assert.equal(call?.body.max_tokens, 128_000)
  assert.deepEqual(call?.body.output_config, { effort: 'xhigh' })
  assert.deepEqual(call?.body.tool_choice, { type: 'auto' })
  assert.equal(call?.body.temperature, undefined)
  assert.equal(call?.body.thinking, undefined)
  assert.equal(JSON.stringify(call?.body.messages).includes('"thinking"'), false)
  assert.equal(next.value.toolCalls[0]?.toolName, 'get_weather')
  assert.deepEqual(next.value.toolCalls[0]?.arguments, { city: 'Prague' })
  assert.equal(next.value.finishReason, 'tool-call')
  assert.equal(next.value.invocations.length, 1)
  const receipt = next.value.invocations[0]?.metadata?.providerWire as ProviderWireReceipt | undefined
  assert.equal(receipt?.reasoningEffort, 'xhigh')
})

test('an agent at effort none runs Claude at low, and the admitted output capacity is the limit', async (t) => {
  const calls = capture(t, () => new Response(JSON.stringify({ id: 'msg_2', type: 'message', role: 'assistant', model: 'claude-opus-5-5',
    content: [{ type: 'text', text: 'Hi.' }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 2 } }),
  { headers: { 'Content-Type': 'application/json' } }))
  const service = createInferenceService(ledgerClaude)
  const result = await service.run({ messages: [{ role: 'user', content: 'Hi' }], model: 'claude-opus-5-5',
    maxOutputTokens: 32_000, reasoningEffort: 'none', requestId: 'ledger-claude-2' })
  service.close()
  assert.equal(result.outputText, 'Hi.')
  assert.equal(calls[0]?.body.max_tokens, 32_000)
  assert.deepEqual(calls[0]?.body.output_config, { effort: 'low' })
  assert.equal(result.invocations.length, 1)
  const receipt = result.invocations[0]?.metadata?.providerWire as ProviderWireReceipt | undefined
  assert.equal(receipt?.reasoningEffort, 'low')
})
