import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createProviderProtocolCapture,
  SYNTHETIC_PROTOCOL_BANK_SHA256,
  type ProviderProtocolCapture,
  type ProviderProtocolCaptureEvent,
} from '../src/inference/provider-protocol-capture.js'
import { collectChatStream, parseOpenAiChatResponse } from '../src/inference/connectors/openai-chat-protocol.js'
import { OpenAiProtocolError } from '../src/inference/connectors/openai-tool-protocol.js'

const diagnostic = (events: ProviderProtocolCaptureEvent[]): ProviderProtocolCapture => ({
  scope: 'agent-reliability-synthetic-bank-v1', bankSha256: SYNTHETIC_PROTOCOL_BANK_SHA256,
  toolNames: ['fixture_read'], onEvent: event => { events.push(event) },
})
const terminal = { transport: 'stream' as const, done: true, usage: {}, outcome: 'complete' as const }
const call = (args: string) => ({ id: 'fixture-id', type: 'function',
  function: { name: 'fixture_read', arguments: args } })
const response = (args: string) => ({ choices: [{ finish_reason: 'tool_calls', message: {
  content: 'ordinary response text', reasoning_content: 'private reasoning', tool_calls: [call(args)],
} }], usage: { prompt_tokens: 10, completion_tokens: 2 } })
const drain = async (body: string, capture?: ProviderProtocolCapture) => {
  const source = collectChatStream(new Response(body), { capture })
  let next = await source.next()
  while (!next.done) next = await source.next()
  return next.value
}

test('capture is opt-in and an invalid bank hash is never enabled', () => {
  const events: ProviderProtocolCaptureEvent[] = []
  const config = { ...diagnostic(events), bankSha256: 'different' } as unknown as ProviderProtocolCapture
  const capture = createProviderProtocolCapture(config)
  capture.fragment({ index: 0, idPresent: true, name: 'fixture_read', argumentsPresent: true, argument: '{}' })
  capture.terminal(terminal)
  assert.deepEqual(events, [])
})

test('trusted compiled suites may opt in with a new bank hash', () => {
  const events: ProviderProtocolCaptureEvent[] = []
  createProviderProtocolCapture({ ...diagnostic(events), bankSha256: 'a'.repeat(64) }).terminal(terminal)
  assert.equal(events.length, 1)
})

test('capture keeps exact synthetic argument bytes and excludes ordinary content and reasoning', () => {
  const events: ProviderProtocolCaptureEvent[] = []
  const args = ' { "title": "Příliš 🦕", "items": [1, null, true] } '
  const result = parseOpenAiChatResponse(response(args), { capture: diagnostic(events) })
  assert.deepEqual(result.toolCalls[0]?.arguments, JSON.parse(args))
  assert.equal(events[0]?.type === 'tool_fragment' && events[0].argumentFragment, args)
  assert.equal(events[0]?.type === 'tool_fragment' && events[0].argumentBytes, Buffer.byteLength(args))
  assert.equal(JSON.stringify(events).includes('ordinary response text'), false)
  assert.equal(JSON.stringify(events).includes('private reasoning'), false)
})

test('missing arguments and explicit empty strings remain distinct diagnostic facts and both fail', () => {
  for (const present of [false, true]) {
    const events: ProviderProtocolCaptureEvent[] = []
    const body = response('')
    if (!present) delete (body.choices[0]!.message.tool_calls[0]!.function as { arguments?: string }).arguments
    assert.throws(() => parseOpenAiChatResponse(body, { capture: diagnostic(events) }),
      (error: unknown) => error instanceof OpenAiProtocolError && error.code === 'invalid_tool_arguments')
    const first = events[0]
    assert.equal(first?.type === 'tool_fragment' && first.argumentsPresent, present)
    assert.equal(first?.type === 'tool_fragment' && first.argumentFragment, present ? '' : undefined)
  }
})

test('unknown names and oversized fragments are omitted and cannot be complete evidence', () => {
  const events: ProviderProtocolCaptureEvent[] = []
  const capture = createProviderProtocolCapture(diagnostic(events))
  capture.fragment({ index: 0, idPresent: true, name: 'ordinary_private_tool',
    argumentsPresent: true, argument: 'private output' })
  capture.fragment({ index: 1, idPresent: true, name: 'fixture_read',
    argumentsPresent: true, argument: 'x'.repeat(8_193) })
  capture.terminal(terminal)
  assert.equal(JSON.stringify(events).includes('private'), false)
  assert.equal(events[0]?.type === 'tool_fragment' && events[0].argumentFragment, undefined)
  assert.equal(events[1]?.type === 'tool_fragment' && events[1].omitted, true)
  assert.equal(events[2]?.type === 'terminal' && events[2].captureComplete, false)
})

test('event and aggregate byte caps preserve a terminal record without changing arguments', () => {
  const events: ProviderProtocolCaptureEvent[] = []
  const capture = createProviderProtocolCapture(diagnostic(events))
  for (let i = 0; i < 300; i += 1) capture.fragment({ index: 0, idPresent: true, name: 'fixture_read',
    argumentsPresent: true, argument: 'x'.repeat(1_000) })
  capture.terminal(terminal)
  assert.equal(events.length, 257)
  assert.ok(events.reduce((bytes, event) => bytes + (event.type === 'tool_fragment'
    && event.argumentFragment ? Buffer.byteLength(event.argumentFragment) : 0), 0) <= 65_536)
  assert.equal(events[256]?.type === 'terminal' && events[256].omittedEvents, 44)
  assert.equal(events[256]?.type === 'terminal' && events[256].captureComplete, false)
})

test('a throwing diagnostic sink does not change a successful result or event ordering', async () => {
  const body = `data: ${JSON.stringify({ choices: [{ delta: { content: 'visible',
    tool_calls: [{ index: 0, ...call('{"a":1}') }] }, finish_reason: 'tool_calls' }] })}\n\n`
    + 'data: [DONE]\n\n'
  const baseline = await drain(body)
  const captured = await drain(body, { ...diagnostic([]), onEvent: () => { throw new Error('sink unavailable') } })
  assert.deepEqual(captured, baseline)
})

test('SSE comments, CRLF, no-space data fields and multi-line JSON frames preserve the call', async () => {
  const body = ': keepalive\r\nevent: ping\r\ndata: {"type":"ping"}\r\n\r\n'
    + 'data:{"choices":\r\ndata: [{"delta":{"tool_calls":[{"index":0,"id":"a","type":"function",'
    + '"function":{"name":"fixture_read","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}\r\n\r\n'
    + 'data:[DONE]'
  assert.deepEqual((await drain(body)).toolCalls, [{ arguments: {}, toolCallId: 'a', toolName: 'fixture_read' }])
})

test('malformed frames are safe typed failures and preserve prior usage', async () => {
  const events: ProviderProtocolCaptureEvent[] = []
  await assert.rejects(drain('data: {"usage":{"prompt_tokens":7,"completion_tokens":3}}\n\n'
    + 'data: private malformed frame\n\n', diagnostic(events)), (error: unknown) => {
    assert.ok(error instanceof OpenAiProtocolError)
    assert.equal(error.code, 'malformed_frame')
    assert.equal(error.usage.totalTokens, 10)
    assert.equal(error.message.includes('private'), false)
    return true
  })
  assert.equal(JSON.stringify(events).includes('private'), false)
  const last = events.at(-1)
  assert.equal(last?.type === 'terminal' && last.outcome, 'protocol_error')
})
