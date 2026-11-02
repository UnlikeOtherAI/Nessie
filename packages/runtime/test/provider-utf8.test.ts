import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { createOpenAiLikeConnector } from '../src/inference/connectors/openai.js'
import { inferenceTransport } from '../src/inference/inference-transport.js'
import type { ProviderProtocolCaptureEvent } from '../src/inference/provider-protocol-capture.js'
import { ProviderInvocationError, type ProviderInvocationResult, type ProviderToolCall } from '../src/inference/types.js'
import { scriptedLanes, scriptedRoutes } from './provider-argument-transport.fixture.js'

const encode = (value: string): Uint8Array => new TextEncoder().encode(value)
const join = (...parts: Uint8Array[]): Uint8Array => {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) { result.set(part, offset); offset += part.length }
  return result
}
const frame = (value: unknown): string => `data: ${JSON.stringify(value)}\n\n`
const done = 'data: [DONE]\n\n'
const usage = { prompt_tokens: 11, completion_tokens: 4, total_tokens: 15,
  prompt_tokens_details: { cached_tokens: 5 } }
const expectedUsage = { inputTokens: 6, outputTokens: 4, totalTokens: 15, cacheReadTokens: 5 }
const usageFrame = frame({ choices: [], usage })
const value = 'Příští krok 🧭 with embedded BOM \uFEFF and actual replacement character \uFFFD'
const call = (argument: string, stream: boolean) => ({ id: 'utf8-call', type: 'function',
  ...(stream ? { index: 0 } : {}), function: { name: 'fixture_read', arguments: JSON.stringify({ value: argument }) } })
const completion = (argument: string, stream: boolean) => ({ choices: [{ finish_reason: 'tool_calls',
  ...(stream ? { delta: { tool_calls: [call(argument, true)] } }
    : { message: { content: null, tool_calls: [call(argument, false)] } }),
}], ...(stream ? {} : { usage }) })

type ByteCase = { id: string; format: 'sse' | 'json'; bytes: Uint8Array; oneByte: boolean;
  accepted: boolean; priorUsage: boolean; priorFinish?: 'stop' }
const cases: ByteCase[] = []
for (const format of ['sse', 'json'] as const) {
  const stream = format === 'sse'
  const wire = stream ? frame(completion(value, true)) + usageFrame + done : JSON.stringify(completion(value, false))
  cases.push({ id: 'valid-unicode-split-at-every-byte', format, bytes: encode(wire),
    oneByte: true, accepted: true, priorUsage: true })
  const preamble = stream ? ': ordinary SSE comment\n\n' : ''
  cases.push({ id: 'single-leading-bom-split-at-every-byte', format,
    bytes: join(new Uint8Array([0xef, 0xbb, 0xbf]), encode(preamble + wire.replaceAll('\n', '\r\n'))),
    oneByte: true, accepted: true, priorUsage: true })

  const marker = 'SCRIPTED_UTF8_MARKER'
  const body = stream ? frame(completion(marker, true)) : JSON.stringify(completion(marker, false))
  const markerIndex = body.indexOf(marker)
  assert.ok(markerIndex >= 0)
  const before = encode(body.slice(0, markerIndex))
  const after = encode(body.slice(markerIndex + marker.length) + (stream ? usageFrame + done : ''))
  for (const invalid of [
    { id: 'invalid-ff-byte-in-argument', bytes: [0xff], oneByte: false },
    { id: 'lone-continuation-byte-in-argument', bytes: [0x80], oneByte: true },
    { id: 'invalid-continuation-across-chunks', bytes: [0xc3, 0x28], oneByte: true },
    { id: 'overlong-utf8-in-argument', bytes: [0xc0, 0xaf], oneByte: false },
    { id: 'encoded-surrogate-in-argument', bytes: [0xed, 0xa0, 0x80], oneByte: false },
    { id: 'truncated-multibyte-sequence-at-eof', bytes: [0xf0, 0x9f], oneByte: true, truncated: true },
  ]) {
    cases.push({ id: invalid.id, format,
      bytes: join(encode(stream ? usageFrame : ''), before, new Uint8Array(invalid.bytes),
        ...(!invalid.truncated ? [after] : [])), oneByte: invalid.oneByte,
      accepted: false, priorUsage: stream })
  }
}
for (const [id, newline] of [['crlf', '\r\n'], ['standalone-cr', '\r']] as const) {
  cases.push({ id: `complete-usage-before-invalid-byte-in-same-chunk-${id}`, format: 'sse',
    bytes: join(encode(usageFrame.replaceAll('\n', newline) + 'data: "'), new Uint8Array([0xff]), encode('"\n\n')),
    oneByte: false, accepted: false, priorUsage: true })
}
cases.push({ id: 'finish-and-usage-before-invalid-byte-in-same-chunk', format: 'sse',
  bytes: join(encode(frame({ choices: [{ delta: { content: 'Finished.' }, finish_reason: 'stop' }] })
    + usageFrame + ': '), new Uint8Array([0xff]), encode('\n\n')),
  oneByte: false, accepted: false, priorUsage: true, priorFinish: 'stop' })
cases.push({ id: 'single-leading-bom-and-standalone-cr-split-every-byte', format: 'sse',
  bytes: join(new Uint8Array([0xef, 0xbb, 0xbf]), encode((frame(completion(value, true))
    + usageFrame + done).replaceAll('\n', '\r'))), oneByte: true, accepted: true, priorUsage: true })
const bankSha256 = createHash('sha256').update(JSON.stringify(cases.map(fixture => ({
  ...fixture, bytes: Array.from(fixture.bytes),
})))).digest('hex')

for (const route of scriptedRoutes) for (const lane of scriptedLanes) for (const fixture of cases) {
  test(`SCRIPTED UTF-8 ${route.name} ${lane.name} ${fixture.format}: ${fixture.id}`, async context => {
    let dispatches = 0
    const capture: ProviderProtocolCaptureEvent[] = []
    const handled: ProviderToolCall[] = []
    const originalMessages = structuredClone(lane.messages)
    context.mock.method(inferenceTransport, 'fetch', async (url: string, init: RequestInit) => {
      dispatches += 1
      assert.equal(url, `${route.baseUrl}/chat/completions`)
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      assert.equal(body.model, route.modelName)
      assert.equal(body.stream === true, fixture.format === 'sse')
      let offset = 0
      return new Response(new ReadableStream<Uint8Array>({ pull(controller) {
        if (offset === fixture.bytes.length) { controller.close(); return }
        const end = fixture.oneByte ? offset + 1 : fixture.bytes.length
        controller.enqueue(fixture.bytes.slice(offset, end))
        offset = end
      } }))
    })
    const connector = createOpenAiLikeConnector(route.provider, route)
    const requestId = `SCRIPTED/utf8/${route.serviceId}/${lane.name}/${fixture.format}/${fixture.id}`
    const request = { requestId, model: route.modelName, messages: lane.messages,
      tools: [{ toolName: 'fixture_read', description: 'Synthetic UTF-8 fixture.', inputSchema: { type: 'object' } }],
      providerProtocolCapture: { scope: 'agent-reliability-synthetic-bank-v1' as const, bankSha256,
        toolNames: ['fixture_read'], onEvent: (event: ProviderProtocolCaptureEvent) => { capture.push(event) } },
    }
    const consume = async (): Promise<ProviderInvocationResult> => {
      let result: ProviderInvocationResult
      if (fixture.format === 'json') result = await connector.invoke(request)
      else {
        const stream = connector.stream!(request)
        let next = await stream.next()
        while (!next.done) next = await stream.next()
        result = next.value
      }
      handled.push(...result.toolCalls)
      return result
    }
    try {
      if (fixture.accepted) {
        const result = await consume()
        assert.deepEqual(result.toolCalls, [{ toolCallId: 'utf8-call', toolName: 'fixture_read', arguments: { value } }])
        assert.deepEqual(result.invocation.usage, expectedUsage)
        assert.equal(result.finishReason, 'tool-call')
      } else {
        await assert.rejects(consume(), (error: unknown) => {
          assert.ok(error instanceof ProviderInvocationError)
          assert.equal(error.providerCode, 'openai_protocol_malformed_frame')
          assert.equal(error.invocation.requestId, requestId)
          assert.equal(error.invocation.finishReason, fixture.priorFinish ?? 'error')
          assert.deepEqual(error.invocation.usage, fixture.priorUsage ? expectedUsage : {})
          assert.equal(error.message.includes('SCRIPTED_UTF8_MARKER'), false)
          assert.equal(error.message.includes('\uFFFD'), false)
          return true
        })
        assert.deepEqual(handled, [], 'malformed bytes cannot release replacement-decoded arguments')
      }
      const terminal = capture.at(-1)
      assert.ok(terminal?.type === 'terminal')
      assert.equal(terminal.outcome, fixture.accepted ? 'complete' : 'protocol_error')
      assert.deepEqual(terminal.usage, fixture.priorUsage ? expectedUsage : {})
      if (!fixture.accepted) {
        assert.equal(terminal.errorCode, 'malformed_frame')
        assert.equal(capture.some(event => event.type === 'tool_fragment'
          && event.argumentFragment?.includes('\uFFFD')), false)
      }
    } finally {
      connector.close()
      assert.equal(dispatches, 1)
      assert.deepEqual(lane.messages, originalMessages)
    }
  })
}
