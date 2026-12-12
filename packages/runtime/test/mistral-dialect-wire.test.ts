import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

import { contentTextFromOpenAi, reasoningTextFromOpenAi } from '../src/inference/connectors.js'
import { createConnectorRegistry } from '../src/inference/connectors/registry.js'
import {
  mistralReasoningEffort,
  mistralToolCallId,
} from '../src/inference/connectors/mistral-dialect.js'
import {
  applyReasoningDialect,
  resolveReasoningDialect,
} from '../src/inference/connectors/reasoning-dialect.js'
import { OpenAiProtocolError } from '../src/inference/connectors/openai-tool-protocol.js'
import type {
  ProviderInvocationResult,
  ProviderMessage,
  ProviderStreamEvent,
} from '../src/inference/types.js'
import { mockInferenceTransport } from './mock-inference-transport.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeEach(mockInferenceTransport)

/**
 * Mistral through Ledger's `mistral` service: scripted bodies and frames in
 * the shapes https://docs.mistral.ai/capabilities/reasoning/ documents. These
 * read the emitted wire; they are not live acceptance.
 */

const LEDGER = 'https://ledger.unlikeotherai.com/v1/mistral'

// Every request field the Mistral chat completions schema defines that Nessie
// can emit. A body outside it would be a field Mistral does not document.
const MISTRAL_FIELDS = new Set(['messages', 'model', 'max_tokens', 'prompt_cache_key', 'reasoning_effort',
  'response_format', 'stream', 'temperature', 'tool_choice', 'tools'])

const assertDocumentedFields = (body: Record<string, unknown>): void => {
  assert.deepEqual(Object.keys(body).filter((key) => !MISTRAL_FIELDS.has(key)), [])
  for (const message of body.messages as Record<string, unknown>[]) {
    assert.equal('reasoning_content' in message, false)
  }
}

const sseBytes = (frames: unknown[], splitAt?: number): Response => {
  const text = [...frames, '[DONE]']
    .map((frame) => `data: ${typeof frame === 'string' ? frame : JSON.stringify(frame)}\n\n`)
    .join('')
  const bytes = new TextEncoder().encode(text)
  const cut = splitAt ?? bytes.length
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, cut))
      if (cut < bytes.length) controller.enqueue(bytes.slice(cut))
      controller.close()
    },
  }), { headers: { 'content-type': 'text/event-stream' } })
}

const drain = async (
  stream: AsyncGenerator<ProviderStreamEvent, ProviderInvocationResult, undefined>,
): Promise<{ events: ProviderStreamEvent[]; result: ProviderInvocationResult }> => {
  const events: ProviderStreamEvent[] = []
  let next = await stream.next()
  while (!next.done) {
    events.push(next.value)
    next = await stream.next()
  }
  return { events, result: next.value }
}

const withFetch = async <T>(
  respond: (body: Record<string, unknown>) => Response,
  run: () => Promise<T>,
): Promise<{ bodies: Record<string, unknown>[]; value: T }> => {
  const originalFetch = globalThis.fetch
  const bodies: Record<string, unknown>[] = []
  globalThis.fetch = (async (_input: string | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    bodies.push(body)
    return respond(body)
  }) as typeof fetch
  try {
    return { bodies, value: await run() }
  } finally {
    globalThis.fetch = originalFetch
  }
}

const connector = () => createConnectorRegistry().getConfigured({
  apiKey: 'lk', baseUrl: LEDGER, provider: 'openai-compatible', serviceId: 'mistral',
})

const tool = { description: 'Forecast', inputSchema: { type: 'object' }, toolName: 'weather' }

const toolRound: ProviderMessage[] = [
  { content: 'You help.', role: 'system' },
  { content: 'What is the weather?', role: 'user' },
  {
    content: 'Checking.',
    reasoning: 'The user wants a forecast; call the tool.',
    role: 'assistant',
    toolCalls: [{ arguments: { city: 'London' }, toolCallId: 'D681PevKs', toolName: 'weather' }],
  },
  { content: '{"forecast":"sunny"}', role: 'tool', toolCallId: 'D681PevKs' },
  // An application-prepared exchange: a Nessie-made id and no provider reasoning.
  {
    content: null,
    role: 'assistant',
    toolCalls: [{ arguments: { q: 'x' }, toolCallId: 'prepared:kb_search:1', toolName: 'weather' }],
  },
  { content: '{"hits":0}', role: 'tool', toolCallId: 'prepared:kb_search:1' },
  { content: 'Earlier reply.', historicalContext: 'assistant', role: 'assistant' },
  { content: 'And tomorrow?', role: 'user' },
]

test('the dialect is chosen by the service id whose first segment is mistral', () => {
  assert.equal(resolveReasoningDialect({ provider: 'openai-compatible', serviceId: 'mistral' }), 'mistral')
  assert.equal(resolveReasoningDialect({ provider: 'openai-compatible', serviceId: 'Mistral-EU' }), 'mistral')
  assert.equal(resolveReasoningDialect({ provider: 'openai-compatible', serviceId: 'mistralish' }), 'openai')
  assert.equal(resolveReasoningDialect({ provider: 'openai-compatible' }), 'openai')
})

test('each EU model receives only an effort it documents', () => {
  // Mistral Small 4: `high` and `none`.
  for (const requested of ['low', 'medium', 'high', undefined]) {
    assert.equal(mistralReasoningEffort('mistral-small-2603', requested, true), 'high')
  }
  assert.equal(mistralReasoningEffort('mistral-small-2603', 'high', false), 'none')
  // Mistral Large 4: `low|medium|high`, never `none`.
  for (const level of ['low', 'medium', 'high'] as const) {
    assert.equal(mistralReasoningEffort('mistral-large-4-0', level, true), level)
  }
  assert.equal(mistralReasoningEffort('mistral-large-4-0', 'xhigh', true), 'high')
  assert.equal(mistralReasoningEffort('mistral-large-4-0', undefined, true), 'high')
  assert.equal(mistralReasoningEffort('mistral-large-4-0', 'high', false), 'low')
  // Ministral documents no reasoning; an unknown model runs at its own default.
  assert.equal(mistralReasoningEffort('ministral-8b-2512', 'high', true), undefined)
  assert.equal(mistralReasoningEffort('ministral-8b-2512', 'none', false), undefined)
  assert.equal(mistralReasoningEffort('codestral-2508', 'high', true), undefined)
})

test('effort none, a silent call and a JSON call run without thinking where the model can', () => {
  const none = { messages: [], model: 'mistral-small-2603', reasoning_effort: 'none', stream: true }
  assert.equal(applyReasoningDialect('mistral', none).reasoning_effort, 'none')
  const large = { ...none, model: 'mistral-large-4-0' }
  assert.equal(applyReasoningDialect('mistral', large).reasoning_effort, 'low')
  const json = { ...none, model: 'mistral-small-2603', reasoning_effort: 'high',
    response_format: { type: 'json_object' } }
  assert.equal(applyReasoningDialect('mistral', json).reasoning_effort, 'none')
  const ministral = { ...none, model: 'ministral-8b-2512' }
  assert.equal('reasoning_effort' in applyReasoningDialect('mistral', ministral), false)
})

test('an agent tool round streams with thinking, replays it as a chunk and maps prepared ids', async () => {
  const { bodies, value } = await withFetch(
    () => sseBytes([
      { choices: [{ delta: { content: [{ type: 'thinking', thinking: [{ type: 'text', text: 'Tomorrow ' }] }],
        role: 'assistant' } }] },
      { choices: [{ delta: { content: [{ type: 'thinking', thinking: [{ type: 'text', text: 'is rainy.' }] },
        { type: 'text', text: 'Rain ' }] } }] },
      { choices: [{ delta: { content: 'tomorrow.' } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { completion_tokens: 9, prompt_tokens: 40,
        total_tokens: 49 } },
    ], 37),
    () => drain(connector().stream!({
      maxOutputTokens: 512, messages: toolRound, model: 'mistral-large-4-0', promptCacheKey: 'run-1',
      reasoningEffort: 'medium', requestId: 'm1', tools: [tool], toolChoice: 'auto',
    })),
  )
  const body = bodies[0]!
  assertDocumentedFields(body)
  assert.equal(body.reasoning_effort, 'medium')
  assert.equal(body.max_tokens, 512)
  assert.equal(body.prompt_cache_key, 'run-1')
  assert.equal(body.tool_choice, 'auto')
  const messages = body.messages as Record<string, unknown>[]
  assert.deepEqual(messages[2]!.content, [
    { type: 'thinking', thinking: [{ type: 'text', text: 'The user wants a forecast; call the tool.' }] },
    { type: 'text', text: 'Checking.' },
  ])
  // A provider-shaped id is untouched; a Nessie-made one maps the same way on call and result.
  assert.equal((messages[2]!.tool_calls as Record<string, unknown>[])[0]!.id, 'D681PevKs')
  assert.equal(messages[3]!.tool_call_id, 'D681PevKs')
  const preparedId = (messages[4]!.tool_calls as Record<string, unknown>[])[0]!.id as string
  assert.match(preparedId, /^[A-Za-z0-9]{9}$/)
  assert.equal(preparedId, mistralToolCallId('prepared:kb_search:1'))
  assert.equal(messages[5]!.tool_call_id, preparedId)
  // Turns without provider reasoning stay plain assistant text: nothing is fabricated.
  assert.equal(messages[4]!.content, '')
  assert.deepEqual([messages[6]!.role, messages[6]!.content], ['assistant', 'Earlier reply.'])

  const reasoning = value.events.filter((e) => e.type === 'reasoning_text.delta')
  assert.deepEqual(reasoning.map((e) => e.type === 'reasoning_text.delta' && e.text), ['Tomorrow ', 'is rainy.'])
  assert.equal(value.result.reasoningText, 'Tomorrow is rainy.')
  assert.equal(value.result.outputText, 'Rain tomorrow.')
  assert.equal(value.result.invocation.usage.outputTokens, 9)
})

test('streamed tool-call deltas keep working beside thinking chunks', async () => {
  const { value } = await withFetch(
    () => sseBytes([
      { choices: [{ delta: { content: [{ type: 'thinking', thinking: [{ type: 'text', text: 'Need data.' }] }] } }] },
      { choices: [{ delta: { tool_calls: [{ function: { arguments: '{"city":', name: 'weather' },
        id: 'Ab3dE6gH9', index: 0, type: 'function' }] } }] },
      { choices: [{ delta: { tool_calls: [{ function: { arguments: '"Paris"}' }, index: 0 }] },
        finish_reason: 'tool_calls' }] },
    ]),
    () => drain(connector().stream!({
      messages: [{ content: 'Paris?', role: 'user' }], model: 'mistral-small-2603',
      reasoningEffort: 'high', requestId: 'm2', tools: [tool],
    })),
  )
  assert.equal(value.result.reasoningText, 'Need data.')
  assert.deepEqual(value.result.toolCalls.map((call) => [call.toolCallId, call.arguments]),
    [['Ab3dE6gH9', { city: 'Paris' }]])
  assert.equal(value.events.some((e) => e.type === 'tool_call.delta'), true)
})

test('a silent utility call goes non-thinking with no stream options and reads a plain string', async () => {
  const { bodies, value } = await withFetch(
    () => new Response(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { content: 'Summary.', role: 'assistant' } }],
      model: 'mistral-small-2603', usage: { completion_tokens: 2, prompt_tokens: 10, total_tokens: 12 },
    })),
    () => connector().invoke({
      maxOutputTokens: 200, messages: toolRound, model: 'mistral-small-2603', reasoningEffort: 'high',
      requestId: 'm3',
    }),
  )
  const body = bodies[0]!
  assertDocumentedFields(body)
  assert.equal(body.reasoning_effort, 'none')
  assert.equal(body.stream, undefined)
  // Mistral asks for thinking to be replayed even when this call does not think.
  assert.equal(Array.isArray((body.messages as Record<string, unknown>[])[2]!.content), true)
  assert.equal(value.outputText, 'Summary.')
  assert.equal(value.reasoningText, undefined)
})

test('a JSON call on Large 4 runs at its lowest level and decodes a non-streamed chunk list', async () => {
  const { bodies, value } = await withFetch(
    () => new Response(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: [
        { type: 'thinking', thinking: [{ type: 'text', text: 'Classify ' }, { type: 'text', text: 'it.' }] },
        { type: 'text', text: '{"label":' }, { type: 'text', text: '"ok"}' },
      ] } }],
    })),
    () => connector().invoke({
      messages: [{ content: 'classify', role: 'user' }], model: 'mistral-large-4-0', reasoningEffort: 'none',
      requestId: 'm4', responseFormat: { type: 'json_object' },
    }),
  )
  assertDocumentedFields(bodies[0]!)
  assert.equal(bodies[0]!.reasoning_effort, 'low')
  assert.deepEqual(bodies[0]!.response_format, { type: 'json_object' })
  assert.equal(value.outputText, '{"label":"ok"}')
  assert.equal(value.reasoningText, 'Classify it.')
})

test('Ministral gets no effort and no replayed thinking; the raw escape hatch is normalised too', async () => {
  const { bodies } = await withFetch(
    () => sseBytes([{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }]),
    () => connector().fetchCompletion({
      max_completion_tokens: 64,
      messages: [{ content: 'Hi', reasoning_content: 'old thought', role: 'assistant' }],
      model: 'ministral-8b-2512', reasoning_effort: 'high', stream: true,
      stream_options: { include_usage: true }, thinking: { type: 'enabled' },
    }),
  )
  const body = bodies[0]!
  assertDocumentedFields(body)
  assert.equal('reasoning_effort' in body, false)
  assert.equal(body.max_tokens, 64)
  assert.deepEqual((body.messages as Record<string, unknown>[])[0], { content: 'Hi', role: 'assistant' })
})

test('the shared readers split chunk lists and refuse an unknown chunk type', () => {
  const delta = { content: [{ type: 'thinking', thinking: [{ type: 'text', text: 'hm' }] },
    { type: 'text', text: 'yes' }] }
  assert.equal(reasoningTextFromOpenAi(delta), 'hm')
  assert.equal(contentTextFromOpenAi(delta), 'yes')
  assert.equal(contentTextFromOpenAi({ content: 'plain' }), 'plain')
  assert.equal(reasoningTextFromOpenAi({ content: 'plain' }), '')
  assert.throws(() => contentTextFromOpenAi({ content: [{ type: 'image_url', image_url: 'x' }] }),
    (error: unknown) => error instanceof OpenAiProtocolError && error.code === 'invalid_chunk')
})

test('tool-call id mapping is deterministic and keeps distinct ids distinct', () => {
  assert.equal(mistralToolCallId('call_1'), mistralToolCallId('call_1'))
  assert.notEqual(mistralToolCallId('call_1'), mistralToolCallId('call_2'))
  assert.equal(mistralToolCallId('Ab3dE6gH9'), 'Ab3dE6gH9')
})
