import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { createInferenceService } from '../src/inference/service.js'
import { createConnectorRegistry } from '../src/inference/connectors/registry.js'
import { applyReasoningDialect } from '../src/inference/connectors/reasoning-dialect.js'
import { applyVercelAnthropicContinuation } from '../src/inference/connectors/vercel-anthropic-messages.js'
import type { InferenceRequest, ModelProviderConfig, ProviderMessage } from '../src/inference/types.js'
import { mockInferenceTransport } from './mock-inference-transport.js'

beforeEach(mockInferenceTransport)

const configs = {
  qwen: { provider: 'openai-compatible', serviceId: 'alibaba', modelName: 'qwen3.8-27b',
    baseUrl: 'https://ledger.unlikeotherai.com/v1/alibaba', apiKey: 'fixture' },
  haiku: { provider: 'openai-compatible', serviceId: 'vercel', modelName: 'anthropic/claude-haiku-5.5',
    baseUrl: 'https://ledger.unlikeotherai.com/v1/vercel', apiKey: 'fixture' },
} satisfies Record<string, ModelProviderConfig>

const tools = [{ toolName: 'fixture_read', description: 'Read the fictional fixture once.',
  inputSchema: { type: 'object', properties: {}, required: [] } }]
const continuation = 'The completion review found unfinished authorized work. Read the remaining fictional fixture.'
const transcript: ProviderMessage[] = [
  { role: 'system', content: 'Initial policy: never invent observations or broaden the request.' },
  { role: 'system', content: 'Initial tool and access context.' },
  { role: 'user', content: 'Read both fictional fixtures once.' },
  { role: 'assistant', content: 'Checking the first fixture.', reasoning: 'Use the granted read.',
    toolCalls: [{ toolCallId: 'read-1', toolName: 'fixture_read', arguments: {} }] },
  { role: 'tool', toolCallId: 'read-1', content: '{"fixture":"first","status":"read"}' },
  { role: 'system', content: 'The first read is complete. Do not repeat it.' },
  { role: 'assistant', content: 'I read the first fixture.', reasoning: 'The first result is known.' },
  { role: 'system', content: continuation },
]

type WireMessage = { role: string; content: unknown; tool_calls?: unknown; tool_call_id?: string }
const capture = async (
  run: () => Promise<void>, inspect: (body: Record<string, unknown>) => void,
): Promise<void> => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async (_url, init) => {
    calls += 1
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    inspect(body)
    const message = { content: '{"needsFollowUp":false,"reason":"Fixture complete"}' }
    const choices = [{ message, finish_reason: 'stop' }]
    return body.stream === true
      ? new Response(`data: ${JSON.stringify({ choices: [{ delta: message, finish_reason: 'stop' }] })}\n\n`
        + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
      : new Response(JSON.stringify({ model: body.model, choices }))
  }) as typeof fetch
  try {
    await run()
    assert.equal(calls, 1, 'the compatibility boundary must not retry or switch providers')
  } finally { globalThis.fetch = originalFetch }
}

const invoke = async (config: ModelProviderConfig, request: InferenceRequest, stream: boolean): Promise<void> => {
  const service = createInferenceService(config)
  try {
    if (!stream) { await service.run(request); return }
    const response = service.stream!(request)
    let next = await response.next()
    while (!next.done) next = await response.next()
    assert.equal(next.value.model, config.modelName)
  } finally { service.close() }
}

// These are the shapes the main loop, workers and silent utilities pass to the
// shared inference service. Assertions inspect the final transport body.
const lanes = [
  { name: 'main', stream: true, messages: transcript.slice(0, 3), tools },
  { name: 'tool-continuation', stream: true, messages: transcript.slice(0, 6), tools },
  { name: 'worker', stream: true, messages: transcript, tools },
  { name: 'silent-utility', stream: false, messages: transcript },
  { name: 'json-follow-up-review', stream: false, messages: transcript, responseFormat: { type: 'json_object' } },
  { name: 'streamed-json-utility', stream: true, messages: transcript, responseFormat: { type: 'json_object' } },
] as const

for (const lane of lanes) {
  for (const effort of ['none', 'low', 'medium', 'high'] as const) {
    test(`Qwen ${lane.name} emits a legal thinking/effort pair (${effort})`, async () => {
      const original = structuredClone(lane.messages)
      await capture(() => invoke(configs.qwen, {
        requestId: `qwen-${lane.name}-${effort}`, messages: [...lane.messages], reasoningEffort: effort,
        ...('tools' in lane ? { tools: [...lane.tools] } : {}),
        ...('responseFormat' in lane ? { responseFormat: lane.responseFormat } : {}),
      }, lane.stream), body => {
        assert.equal(body.model, configs.qwen.modelName)
        const thinking = lane.stream && !('responseFormat' in lane) && effort !== 'none'
        assert.equal(body.enable_thinking, thinking)
        assert.equal(body.reasoning_effort, thinking ? effort : undefined)
        if (!thinking) assert.equal(Object.hasOwn(body, 'reasoning_effort'), false)
        assert.equal((body.messages as WireMessage[]).at(-1)?.role, lane.messages.at(-1)?.role)
      })
      assert.deepEqual(lane.messages, original)
    })
  }
}

for (const lane of lanes) {
  test(`Haiku ${lane.name} retains application chronology and tool pairing`, async () => {
    const original = structuredClone(lane.messages)
    await capture(() => invoke(configs.haiku, {
      requestId: `haiku-${lane.name}`, messages: [...lane.messages], reasoningEffort: 'medium',
      ...('tools' in lane ? { tools: [...lane.tools] } : {}),
      ...('responseFormat' in lane ? { responseFormat: lane.responseFormat } : {}),
    }, lane.stream), body => {
      assert.equal(body.model, configs.haiku.modelName)
      const messages = body.messages as WireMessage[]
      assert.equal(messages.length, lane.messages.length, 'no synthetic human turn is appended')
      let started = false
      lane.messages.forEach((source, index) => {
        const wire = messages[index]!
        if (source.role !== 'system') started = true
        if (source.role === 'system' && started) {
          assert.equal(wire.role, 'user')
          assert.equal(wire.content, '<nessie_application_instruction source_role="system">\n'
            + source.content + '\n</nessie_application_instruction>')
        } else {
          assert.equal(wire.role, source.role)
          assert.equal(wire.content, source.content ?? '')
        }
        if (source.role === 'assistant' && source.toolCalls?.length) {
          assert.deepEqual(wire.tool_calls, source.toolCalls.map(call => ({
            id: call.toolCallId, type: 'function',
            function: { name: call.toolName, arguments: JSON.stringify(call.arguments) },
          })))
        }
        if (source.role === 'tool') assert.equal(wire.tool_call_id, source.toolCallId)
      })
      assert.notEqual(messages.at(-1)?.role, 'assistant', 'existing correction must not become assistant prefill')
      assert.equal(body.tools === undefined, !('tools' in lane))
    })
    assert.deepEqual(lane.messages, original, 'original roles/content remain the source of provenance')
  })
}

test('raw Designer bodies receive both compatibility normalizations at the transport boundary', async () => {
  for (const [name, config] of Object.entries(configs)) {
    const connector = createConnectorRegistry().getConfigured(config)
    const body = { model: config.modelName, reasoning_effort: 'medium',
      response_format: { type: 'json_object' }, messages: [
        { role: 'system', content: 'Initial policy.' }, { role: 'user', content: 'Inspect the fixture.' },
        { role: 'assistant', content: 'Partial result.' }, { role: 'system', content: continuation },
      ] }
    const original = structuredClone(body)
    try {
      await capture(async () => { await connector.fetchCompletion(body) }, wire => {
        assert.equal(wire.model, config.modelName)
        if (name === 'qwen') {
          assert.equal(wire.enable_thinking, false)
          assert.equal(Object.hasOwn(wire, 'reasoning_effort'), false)
          assert.deepEqual(wire.messages, body.messages)
        } else {
          assert.equal((wire.messages as WireMessage[]).at(-1)?.role, 'user')
          assert.match(String((wire.messages as WireMessage[]).at(-1)?.content), /source_role="system"/)
        }
      })
      assert.deepEqual(body, original)
    } finally { connector.close() }
  }
})

test('only the declared Vercel Anthropic route rewrites existing later system messages', () => {
  const body = { model: configs.haiku.modelName, messages: transcript }
  for (const route of [
    { provider: 'openai-compatible', serviceId: 'openrouter' },
    { provider: 'openai-compatible', serviceId: 'alibaba' },
    { provider: 'openai', serviceId: 'openai' },
    { provider: 'deepseek', serviceId: 'deepseek' },
  ] as const) assert.equal(applyVercelAnthropicContinuation(route, body), body)
  const otherModel = { ...body, model: 'openai/gpt-5-mini' }
  assert.equal(applyVercelAnthropicContinuation(configs.haiku, otherModel), otherModel)
  const genuinePrefill = { ...body, messages: transcript.slice(0, 7) }
  const wire = applyVercelAnthropicContinuation(configs.haiku, genuinePrefill)
  assert.equal(wire.messages instanceof Array && wire.messages.at(-1)?.role, 'assistant')
  assert.equal((wire.messages as unknown[]).length, genuinePrefill.messages.length)
})

for (const config of [
  { ...configs.haiku, serviceId: 'openrouter', baseUrl: 'https://ledger.unlikeotherai.com/v1/openrouter' },
  { ...configs.haiku, modelName: 'openai/gpt-5-mini' },
]) {
  test(`other route retains system roles (${config.serviceId}/${config.modelName})`, async () => {
    await capture(() => invoke(config, {
      requestId: 'unchanged-route', messages: transcript, reasoningEffort: 'medium', tools,
    }, true), body => {
      assert.deepEqual((body.messages as WireMessage[]).map(message => message.role),
        transcript.map(message => message.role))
      assert.equal((body.messages as WireMessage[]).at(-1)?.content, continuation)
    })
  })
}

test('DashScope effort stripping does not mutate input or change other dialects', () => {
  const body = { model: 'qwen3.8-27b', reasoning_effort: 'medium', response_format: { type: 'json_object' } }
  assert.equal(applyReasoningDialect('dashscope', body).reasoning_effort, undefined)
  assert.equal(body.reasoning_effort, 'medium')
  assert.equal(applyReasoningDialect('openai', body).reasoning_effort, 'medium')
  assert.equal(applyReasoningDialect('deepseek', body).reasoning_effort, 'medium')
})
