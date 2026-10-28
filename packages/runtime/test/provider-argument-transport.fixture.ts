import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import type { TestContext } from 'node:test'
import { createOpenAiLikeConnector } from '../src/inference/connectors/openai.js'
import { inferenceTransport } from '../src/inference/inference-transport.js'
import type { ProviderProtocolCaptureEvent } from '../src/inference/provider-protocol-capture.js'
import type {
  ModelProviderConfig, ProviderInvocationResult, ProviderMessage, ProviderStreamEvent, ProviderToolCall,
} from '../src/inference/types.js'
import {
  scriptedAcceptedArguments, scriptedRejectedArguments, type ScriptedArgumentCase,
} from './provider-argument-corpus.fixture.js'

// This code-owned hash identifies only this SCRIPTED test corpus. It is not
// the original FullSend bank hash or evidence of an actual provider capture.
export const scriptedArgumentCorpusSha256 = createHash('sha256')
  .update(JSON.stringify([...scriptedAcceptedArguments, ...scriptedRejectedArguments])).digest('hex')

export const scriptedRoutes = [
  { name: 'DeepSeek', provider: 'deepseek', serviceId: 'deepseek', modelName: 'deepseek-flash',
    baseUrl: 'https://ledger.unlikeotherai.com/v1/deepseek', apiKey: 'SCRIPTED' },
  { name: 'Alibaba Qwen', provider: 'openai-compatible', serviceId: 'alibaba', modelName: 'qwen3.8-27b',
    baseUrl: 'https://ledger.unlikeotherai.com/v1/alibaba', apiKey: 'SCRIPTED' },
  { name: 'Vercel Anthropic', provider: 'openai-compatible', serviceId: 'vercel',
    modelName: 'anthropic/claude-haiku-5.5', baseUrl: 'https://ledger.unlikeotherai.com/v1/vercel', apiKey: 'SCRIPTED' },
] satisfies Array<ModelProviderConfig & { name: string; modelName: string; baseUrl: string }>

const initialMessages: ProviderMessage[] = [
  { role: 'system', content: 'Synthetic fixture. Preserve exact arguments and call identity.' },
  { role: 'user', content: 'Read the fictional fixture in the admitted scope.' },
]
export const scriptedLanes: Array<{ name: string; messages: ProviderMessage[] }> = [
  { name: 'main', messages: initialMessages },
  { name: 'continuation', messages: [...initialMessages,
    { role: 'assistant', content: 'First fixture read.', reasoning: 'Read once.',
      toolCalls: [{ toolCallId: 'prior-call', toolName: 'fixture_read', arguments: { fixture: 'prior' } }] },
    { role: 'tool', toolCallId: 'prior-call', content: '{"fixture":"prior","read":true}' },
    { role: 'system', content: 'Continue the remaining authorized fixture. Keep completed work intact.' },
  ] },
]

// Split UTF-8 bytes and SSE lines independently of logical frame boundaries.
// This includes cuts inside multibyte characters, JSON escapes and CR/LF pairs.
const fragmentedBody = (wire: string): ReadableStream<Uint8Array> => {
  const bytes = new TextEncoder().encode(wire)
  const widths = [1, 2, 7, 3, 13, 5]
  let offset = 0
  let part = 0
  return new ReadableStream({ pull(controller) {
    if (offset >= bytes.length) { controller.close(); return }
    const end = Math.min(offset + widths[part++ % widths.length]!, bytes.length)
    controller.enqueue(bytes.slice(offset, end))
    offset = end
  } })
}

export const runScriptedArgumentCase = async (input: {
  context: TestContext
  route: typeof scriptedRoutes[number]
  lane: typeof scriptedLanes[number]
  fixture: ScriptedArgumentCase
  handled: ProviderToolCall[]
  capture: ProviderProtocolCaptureEvent[]
}): Promise<{ result: ProviderInvocationResult; events: ProviderStreamEvent[] }> => {
  const { context, route, lane, fixture, handled } = input
  const originalMessages = structuredClone(lane.messages)
  let requests = 0
  context.mock.method(inferenceTransport, 'fetch', async (url: string, init: RequestInit) => {
    requests++
    assert.equal(url, `${route.baseUrl}/chat/completions`)
    assert.equal(init.method, 'POST')
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    assert.equal(body.model, route.modelName, 'the corpus must not substitute a model')
    assert.equal(body.stream === true, fixture.format === 'sse')
    assert.equal(Object.hasOwn(body, 'providerProtocolCapture'), false, 'local capture callbacks never enter JSON')
    assert.equal(Array.isArray(body.tools) && body.tools.length, 2)
    const wireMessages = body.messages as Array<Record<string, unknown>>
    assert.equal(wireMessages.length, lane.messages.length)
    if (lane.name === 'continuation') {
      assert.deepEqual(wireMessages[2]?.tool_calls, [{ id: 'prior-call', type: 'function',
        function: { name: 'fixture_read', arguments: '{"fixture":"prior"}' } }])
      assert.equal(wireMessages[3]?.tool_call_id, 'prior-call')
      const last = wireMessages.at(-1)!
      assert.equal(last.role, route.serviceId === 'vercel' ? 'user' : 'system')
      const source = lane.messages.at(-1)!
      assert.equal(last.content, route.serviceId === 'vercel'
        ? `<nessie_application_instruction source_role="system">\n${source.content}\n</nessie_application_instruction>`
        : source.content)
    }
    return new Response(fragmentedBody(fixture.wire), { headers: {
      'content-type': fixture.format === 'sse' ? 'text/event-stream' : 'application/json',
    } })
  })
  const connector = createOpenAiLikeConnector(route.provider, route)
  const request = {
    requestId: `SCRIPTED/${route.serviceId}/${lane.name}/${fixture.format}/${fixture.id}`,
    model: route.modelName, messages: lane.messages, reasoningEffort: 'medium' as const,
    providerProtocolCapture: {
      scope: 'agent-reliability-synthetic-bank-v1' as const,
      bankSha256: scriptedArgumentCorpusSha256,
      toolNames: ['fixture_read', 'fixture_empty'],
      onEvent: (event: ProviderProtocolCaptureEvent) => input.capture.push(event),
    },
    tools: ['fixture_read', 'fixture_empty'].map(toolName => ({
      toolName, description: 'Read a synthetic fixture.', inputSchema: { type: 'object' },
    })),
  }
  const events: ProviderStreamEvent[] = []
  try {
    let result: ProviderInvocationResult
    if (fixture.format === 'json') result = await connector.invoke(request)
    else {
      const stream = connector.stream!(request)
      let next = await stream.next()
      while (!next.done) { events.push(next.value); next = await stream.next() }
      result = next.value
    }
    // This sentinel represents the first caller allowed to dispatch completed
    // connector calls. A rejected response must never enter it, even when a
    // different call in the same response is valid.
    for (const toolCall of result.toolCalls) handled.push(structuredClone(toolCall))
    return { result, events }
  } finally {
    connector.close()
    assert.equal(requests, 1, 'protocol validation must not redispatch or switch routes')
    assert.deepEqual(lane.messages, originalMessages, 'continuation provenance must remain intact')
  }
}
