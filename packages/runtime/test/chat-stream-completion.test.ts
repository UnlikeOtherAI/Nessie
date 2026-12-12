import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { createOpenAiLikeConnector } from '../src/inference/connectors/openai.js'
import { inferenceTransport } from '../src/inference/inference-transport.js'
import type { OpenAiProtocolErrorCode } from '../src/inference/connectors/openai-tool-protocol.js'
import type { ProviderProtocolCaptureEvent } from '../src/inference/provider-protocol-capture.js'
import { ProviderInvocationError, type ProviderStreamEvent, type ProviderToolCall } from '../src/inference/types.js'
import { scriptedLanes, scriptedRoutes } from './provider-argument-transport.fixture.js'

const frame = (value: unknown): string => `data: ${JSON.stringify(value)}\n\n`
const usage = { prompt_tokens: 19, completion_tokens: 7, total_tokens: 26,
  prompt_tokens_details: { cached_tokens: 11 } }
const expectedUsage = { inputTokens: 8, outputTokens: 7, totalTokens: 26, cacheReadTokens: 11 }
const usageFrame = frame({ choices: [], usage })
const text = frame({ choices: [{ delta: { content: 'Partial.' } }] })
const finish = (reason = 'stop') => frame({ choices: [{ delta: {}, finish_reason: reason }] })
const done = 'data: [DONE]\n\n'
const tool = (name = 'fixture_read', args = '{}', id = 'fixture-call') => ({ index: 0, id, type: 'function',
  function: { name, arguments: args } })
const toolFrame = (call: unknown) => frame({ choices: [{ delta: { content: 'Partial.', tool_calls: [call] } }] })
const privateError = 'SCRIPTED_PRIVATE_PROVIDER_ERROR'
const structuredFailure = { type: 'structured_output_failed', code: 'structured_output_failed', message: privateError }

type CompletionCase = { id: string; wire: string; finishReason?: string; code?: OpenAiProtocolErrorCode;
  outcome: Extract<ProviderProtocolCaptureEvent, { type: 'terminal' }>['outcome']; providerCode?: string;
  done: boolean; hasUsage: boolean; outputText?: string; calls?: ProviderToolCall[]; readError?: true }
const cases: CompletionCase[] = [
  { id: 'text-eof-before-finish', wire: text + usageFrame, code: 'incomplete_stream',
    outcome: 'incomplete_transport', done: false, hasUsage: true },
  { id: 'text-eof-after-stop-and-final-usage-without-newline', wire: text + finish()
    + `data: ${JSON.stringify({ choices: [], usage })}`, code: 'incomplete_stream',
    finishReason: 'stop', outcome: 'incomplete_transport', done: false, hasUsage: true },
  { id: 'reasoning-only-eof', wire: frame({ choices: [{ delta: { reasoning_content: 'Scripted thought.' } }] })
    + usageFrame, code: 'incomplete_stream', outcome: 'incomplete_transport', done: false, hasUsage: true },
  { id: 'usage-only-eof', wire: usageFrame, code: 'incomplete_stream',
    outcome: 'incomplete_transport', done: false, hasUsage: true },
  { id: 'empty-eof', wire: '', code: 'incomplete_stream',
    outcome: 'incomplete_transport', done: false, hasUsage: false },
  { id: 'text-done-without-finish', wire: text + usageFrame + done, code: 'incomplete_stream',
    outcome: 'protocol_error', done: true, hasUsage: true },
  { id: 'mixed-eof-after-tool-finish', wire: toolFrame(tool()) + finish('tool_calls') + usageFrame,
    code: 'incomplete_tool_call', finishReason: 'tool-call',
    outcome: 'incomplete_transport', done: false, hasUsage: true },
  { id: 'mixed-done-without-finish', wire: toolFrame(tool()) + usageFrame + done,
    code: 'incomplete_tool_call', outcome: 'protocol_error', done: true, hasUsage: true },
  { id: 'text-length-eof', wire: text + finish('length') + usageFrame, code: 'incomplete_stream',
    finishReason: 'length', outcome: 'incomplete_transport', done: false, hasUsage: true },
  { id: 'structured-stream-refusal', wire: ': keep-alive\n\n' + frame({ error: structuredFailure }) + done,
    outcome: 'provider_error', providerCode: 'structured_output_failed', done: false, hasUsage: false },
  { id: 'unrecognized-provider-error-after-tool-delta', wire: toolFrame(tool()) + usageFrame
    + frame({ error: { message: privateError, type: 'server_error', code: privateError } }) + done,
    outcome: 'provider_error', providerCode: 'openai_stream_provider_error', done: false, hasUsage: true },
  { id: 'malformed-error-envelope', wire: frame({ error: { ...structuredFailure, message: [] } }) + done,
    outcome: 'protocol_error', code: 'invalid_chunk', done: false, hasUsage: false },
  { id: 'error-envelope-cannot-also-complete-the-turn', wire: frame({ error: structuredFailure, choices: [] }) + done,
    outcome: 'protocol_error', code: 'invalid_chunk', done: false, hasUsage: false },
  { id: 'split-function-name-is-not-concatenated', wire: toolFrame(tool('fixture_', ''))
    + toolFrame(tool('read')) + finish('tool_calls') + usageFrame + done,
    code: 'invalid_tool_call', outcome: 'protocol_error', done: false, hasUsage: false },
  { id: 'changed-call-id-is-not-rebound', wire: toolFrame(tool('fixture_read', '', 'first'))
    + toolFrame(tool('fixture_read', '{}', 'second')) + finish('tool_calls') + usageFrame + done,
    code: 'invalid_tool_call', outcome: 'protocol_error', done: false, hasUsage: false },
  { id: 'text-stop-complete', wire: text + finish() + usageFrame + done, finishReason: 'stop',
    outcome: 'complete', done: true, hasUsage: true, outputText: 'Partial.', calls: [] },
  { id: 'repeated-stable-function-identity', wire: toolFrame(tool('fixture_read', ''))
    + toolFrame(tool()) + finish('tool_calls') + usageFrame + done, finishReason: 'tool-call',
    outcome: 'complete', done: true, hasUsage: true, outputText: 'Partial.Partial.',
    calls: [{ toolCallId: 'fixture-call', toolName: 'fixture_read', arguments: {} }] },
  { id: 'mixed-complete', wire: toolFrame(tool()) + finish('tool_calls') + usageFrame + done,
    finishReason: 'tool-call', outcome: 'complete', done: true, hasUsage: true, outputText: 'Partial.',
    calls: [{ toolCallId: 'fixture-call', toolName: 'fixture_read', arguments: {} }] },
  { id: 'read-error-after-text-stop-and-usage', wire: text + finish() + usageFrame,
    readError: true, finishReason: 'stop', outcome: 'transport_error', done: false, hasUsage: true },
  { id: 'read-error-after-mixed-tool-finish-and-usage', wire: toolFrame(tool()) + finish('tool_calls') + usageFrame,
    readError: true, finishReason: 'tool-call', outcome: 'transport_error', done: false, hasUsage: true },
]
const bankSha256 = createHash('sha256').update(JSON.stringify(cases)).digest('hex')

for (const route of scriptedRoutes) for (const lane of scriptedLanes) for (const fixture of cases) {
  test(`SCRIPTED completion ${route.name} ${lane.name}: ${fixture.id}`, async context => {
    const capture: ProviderProtocolCaptureEvent[] = []
    const events: ProviderStreamEvent[] = []
    const handled: ProviderToolCall[] = []
    const sourceMessages = structuredClone(lane.messages)
    const foreignError = Object.freeze(new Error('SCRIPTED_PRIVATE_READ_ERROR'))
    let requests = 0
    context.mock.method(inferenceTransport, 'fetch', async (url: string, init: RequestInit) => {
      requests += 1
      assert.equal(url, `${route.baseUrl}/chat/completions`)
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      assert.equal(body.model, route.modelName)
      assert.equal(body.stream, true)
      assert.equal(Object.hasOwn(body, 'providerProtocolCapture'), false)
      if (!fixture.readError) return new Response(fixture.wire)
      let emitted = false
      return new Response(new ReadableStream<Uint8Array>({ pull(controller) {
        if (emitted) { controller.error(foreignError); return }
        emitted = true
        controller.enqueue(new TextEncoder().encode(fixture.wire))
      } }))
    })
    const connector = createOpenAiLikeConnector(route.provider, route)
    const requestId = `SCRIPTED/completion/${route.serviceId}/${lane.name}/${fixture.id}`
    const stream = connector.stream!({ requestId, correlationId: 'SCRIPTED-completion-correlation',
      model: route.modelName, messages: lane.messages, reasoningEffort: 'medium',
      tools: [{ toolName: 'fixture_read', description: 'Read a synthetic fixture.', inputSchema: { type: 'object' } }],
      providerProtocolCapture: { scope: 'agent-reliability-synthetic-bank-v1', bankSha256,
        toolNames: ['fixture_read'], onEvent: event => { capture.push(event) } },
    })
    const consume = async () => {
      let next = await stream.next()
      while (!next.done) { events.push(next.value); next = await stream.next() }
      for (const call of next.value.toolCalls) handled.push(call)
      return next.value
    }
    try {
      if (fixture.outcome === 'complete') {
        const result = await consume()
        assert.equal(result.outputText, fixture.outputText)
        assert.equal(result.finishReason, fixture.finishReason)
        assert.deepEqual(handled, fixture.calls)
        assert.deepEqual(result.invocation.usage, expectedUsage)
      } else {
        await assert.rejects(consume(), (error: unknown) => {
          assert.ok(error instanceof ProviderInvocationError)
          assert.equal(error.providerCode, fixture.providerCode ?? (fixture.readError ? 'openai_transport_interrupted'
            : `openai_protocol_${fixture.code}`))
          assert.equal(error.invocation.requestId, requestId)
          assert.equal(error.invocation.correlationId, 'SCRIPTED-completion-correlation')
          assert.equal(error.invocation.model, route.modelName)
          assert.equal(error.invocation.provider, route.provider)
          assert.equal(error.invocation.finishReason, fixture.finishReason ?? 'error')
          assert.deepEqual(error.invocation.usage, fixture.hasUsage ? expectedUsage : {})
          assert.equal(error.message.includes('SCRIPTED_PRIVATE_READ_ERROR'), false)
          assert.equal(error.message.includes(privateError), false)
          return true
        })
        assert.deepEqual(handled, [])
      }
      assert.equal(capture.filter(event => event.type === 'terminal').length, 1)
      const terminal = capture.at(-1)
      assert.ok(terminal?.type === 'terminal')
      assert.equal(terminal.outcome, fixture.outcome)
      assert.equal(terminal.done, fixture.done)
      assert.equal(terminal.finishReason, fixture.finishReason)
      assert.deepEqual(terminal.usage, fixture.hasUsage ? expectedUsage : {})
      if (fixture.providerCode) assert.equal(terminal.errorCode, fixture.providerCode)
      assert.equal(JSON.stringify(capture).includes('SCRIPTED_PRIVATE_READ_ERROR'), false)
      assert.equal(JSON.stringify(capture).includes(privateError), false)
      if (fixture.wire.startsWith(text) || fixture.wire.startsWith(toolFrame(tool()))) {
        assert.ok(events.some(event => event.type === 'output_text.delta' && event.text === 'Partial.'))
      }
      assert.equal(foreignError.message, 'SCRIPTED_PRIVATE_READ_ERROR')
      assert.equal(Object.hasOwn(foreignError, 'usage'), false)
    } finally {
      connector.close()
      assert.equal(requests, 1, 'an incomplete or failed stream must not redispatch')
      assert.deepEqual(lane.messages, sourceMessages)
    }
  })
}
