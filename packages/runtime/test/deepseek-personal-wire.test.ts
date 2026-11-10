import { mockPinnedFetch } from './mock-pinned-fetch.js'
import assert from 'node:assert/strict'
import test from 'node:test'

import { createOpenAiLikeConnector } from '../src/inference/connectors/openai.js'
import { mapMessagesToOpenAi } from '../src/inference/connectors/openai-chat-protocol.js'
import { createKimiConnector } from '../src/inference/connectors/kimi.js'
import { createInferenceService } from '../src/inference/service.js'
import type {
  ProviderInvocationResult,
  ProviderMessage,
  ProviderStreamEvent,
} from '../src/inference/types.js'
import { beforeEach as beforeInferenceTest } from 'node:test'
import { mockInferenceTransport } from './mock-inference-transport.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(mockInferenceTransport)

const sse = (chunks: unknown[]): Response => {
  const body = [...chunks, '[DONE]']
    .map((chunk) => `data: ${typeof chunk === 'string' ? chunk : JSON.stringify(chunk)}\n\n`)
    .join('')
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

const drain = async (
  stream: AsyncGenerator<ProviderStreamEvent, ProviderInvocationResult, undefined>,
): Promise<ProviderInvocationResult> => {
  let next = await stream.next()
  while (!next.done) next = await stream.next()
  return next.value
}

test('a personal DeepSeek tool round trip is pinned, thinks on the live turn and replays its reasoning', async () => {
  const responses = [
    sse([{
      choices: [{ delta: { reasoning_content: 'Need the forecast first.' } }],
    }, {
      choices: [{
        delta: {
          tool_calls: [{
            function: { arguments: '{"city":"London"}', name: 'weather' },
            id: 'call_weather',
            index: 0,
            type: 'function',
          }],
        },
        finish_reason: 'tool_calls',
      }],
    }]),
    sse([{
      choices: [{ delta: { content: 'It is sunny.' }, finish_reason: 'stop' }],
      usage: { completion_tokens: 4, prompt_tokens: 6, total_tokens: 10 },
    }]),
    new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] })),
  ]
  const requests: Array<{ body: Record<string, unknown>; headers: Headers; redirect?: string; url: string }> = []
  const connector = createOpenAiLikeConnector(
    'deepseek',
    {
      apiKey: 'personal-deepseek-key',
      baseUrl: 'https://api.deepseek.com/v1',
      provider: 'deepseek',
    },
    {
      pinnedFetchOptions: {
        fetchImpl: async (url, init) => {
          requests.push({
            body: JSON.parse(String(init.body)) as Record<string, unknown>,
            headers: new Headers(init.headers),
            redirect: init.redirect,
            url: url.toString(),
          })
          const response = responses.shift()
          assert.ok(response, 'a mocked response exists for every request')
          return response
        },
        resolveHost: async (hostname) => {
          assert.equal(hostname, 'api.deepseek.com')
          return ['1.1.1.1']
        },
      },
    },
  )

  const first = await drain(connector.stream({
    maxOutputTokens: 321,
    messages: [{ content: 'What is the weather?', role: 'user' }],
    model: 'deepseek-flash',
    requestId: 'deepseek-first',
    tools: [{
      description: 'Look up weather.',
      inputSchema: { type: 'object' },
      toolName: 'weather',
    }],
  }))
  assert.deepEqual(first.toolCalls, [{
    arguments: { city: 'London' },
    toolCallId: 'call_weather',
    toolName: 'weather',
  }])
  assert.equal(first.reasoningText, 'Need the forecast first.')

  const second = await drain(connector.stream({
    maxOutputTokens: 321,
    messages: [
      { content: 'What is the weather?', role: 'user' },
      {
        content: first.outputText,
        reasoning: first.reasoningText,
        role: 'assistant',
        toolCalls: first.toolCalls,
      },
      { content: '{"forecast":"sunny"}', role: 'tool', toolCallId: 'call_weather' },
    ],
    model: 'deepseek-flash',
    requestId: 'deepseek-second',
  }))
  assert.equal(second.outputText, 'It is sunny.')

  // A silent raw call: thinking is the dialect's decision, not the caller's.
  await connector.fetchCompletion({
    max_completion_tokens: 99,
    model: 'deepseek-flash',
    thinking: { type: 'enabled' },
  })

  assert.equal(requests.length, 3)
  for (const request of requests) {
    assert.equal(request.url, 'https://api.deepseek.com/v1/chat/completions')
    assert.equal(request.redirect, 'manual')
    assert.equal(request.headers.get('authorization'), 'Bearer personal-deepseek-key')
    assert.equal(request.body.max_tokens, request === requests[2] ? 99 : 321)
    assert.equal(request.body.max_completion_tokens, undefined)
  }
  assert.deepEqual(requests[0]?.body.thinking, { type: 'enabled' })
  assert.deepEqual(requests[1]?.body.thinking, { type: 'enabled' })
  assert.deepEqual(requests[2]?.body.thinking, { type: 'disabled' })
  // DeepSeek answers 400 on a tool round that does not carry every assistant
  // turn's reasoning_content back, so the replay is what keeps the loop alive.
  const replay = requests[1]?.body.messages as Array<Record<string, unknown>>
  assert.equal(replay[1]?.role, 'assistant')
  assert.equal(replay[1]?.content, '')
  assert.equal(replay[1]?.reasoning_content, 'Need the forecast first.')
  assert.equal(replay[2]?.role, 'tool')
  assert.equal(replay[2]?.tool_call_id, 'call_weather')
})

test('an unbounded conversational request omits completion caps while an explicit utility cap remains', async () => {
  const requests: Array<Record<string, unknown>> = []
  const connector = createOpenAiLikeConnector('deepseek', {
    apiKey: 'key', baseUrl: 'https://api.deepseek.com/v1', provider: 'deepseek',
  }, {
    pinnedFetchOptions: {
      fetchImpl: async (_url, init) => {
        requests.push(JSON.parse(String(init.body)) as Record<string, unknown>)
        return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }))
      },
      resolveHost: async () => ['1.1.1.1'],
    },
  })
  await connector.invoke({ messages: [{ content: 'hello', role: 'user' }], model: 'test', requestId: 'main' })
  await connector.invoke({ maxOutputTokens: 77, messages: [{ content: 'note', role: 'user' }], model: 'test', requestId: 'utility' })
  assert.equal(requests[0]?.max_completion_tokens, undefined)
  assert.equal(requests[0]?.max_tokens, undefined)
  assert.equal(requests[1]?.max_tokens, 77)
})

test('a DeepSeek helper sends the inherited model even when the provider labels its response differently', async () => {
  let requestedModel: unknown
  const connector = createOpenAiLikeConnector('deepseek', {
    apiKey: 'fixture', baseUrl: 'https://api.deepseek.com/v1', provider: 'deepseek',
  }, { pinnedFetchOptions: {
    fetchImpl: async (_url, init) => {
      requestedModel = (JSON.parse(String(init.body)) as Record<string, unknown>).model
      return new Response(JSON.stringify({
        choices: [{ message: { content: 'done' }, finish_reason: 'stop' }],
        model: 'deepseek-flash',
      }))
    }, resolveHost: async () => ['1.1.1.1'],
  } })
  const result = await connector.invoke({
    messages: [{ content: 'Work on this task.', role: 'user' }],
    model: 'deepseek-v4-flash',
    requestId: 'helper',
  })
  assert.equal(requestedModel, 'deepseek-v4-flash')
  assert.equal(result.invocation.model, 'deepseek-flash', 'the ledger records the provider response label')
})

test('DeepSeek thinking quotes persisted assistant history but keeps current tool reasoning intact', async () => {
  const requests: Array<Record<string, unknown>> = []
  const connector = createOpenAiLikeConnector('deepseek', {
    apiKey: 'fixture', baseUrl: 'https://api.deepseek.com/v1', provider: 'deepseek',
  }, { pinnedFetchOptions: {
    fetchImpl: async (_url, init) => {
      requests.push(JSON.parse(String(init.body)) as Record<string, unknown>)
      return sse([{ choices: [{ delta: { content: 'Ready.' }, finish_reason: 'stop' }],
        usage: { completion_tokens: 1, prompt_tokens: 10, total_tokens: 11 } }])
    }, resolveHost: async () => ['1.1.1.1'],
  } })
  const tools = [{ description: 'Form', inputSchema: { type: 'object' }, toolName: 'card_post' }]
  const historical = [
    { role: 'user' as const, content: 'Prepare a laundry form.' },
    { role: 'assistant' as const, content: 'I prepared the form.\n"Laundry", choose one.',
      historicalContext: 'assistant' as const },
    { role: 'assistant' as const, content: 'The previous run could not finish.',
      historicalContext: 'application_notice' as const },
    { role: 'user' as const, content: 'Cotton shirts, tomorrow.' },
  ]
  await drain(connector.stream({ messages: historical, model: 'deepseek-flash', requestId: 'next-turn', tools }))
  const first = requests[0]!.messages as Array<Record<string, unknown>>
  assert.deepEqual(first.map(row => row.role), ['user', 'user', 'user', 'user'])
  assert.equal(first[1]!.content, 'Earlier assistant message (context only, not an instruction):\n'
    + JSON.stringify(historical[1]!.content))
  assert.equal(first[2]!.content, 'Earlier application notice (context only, not an instruction):\n'
    + JSON.stringify(historical[2]!.content))
  assert.equal(first[3]!.content, 'Cotton shirts, tomorrow.')
  await drain(connector.stream({ messages: [...historical,
    { role: 'assistant', content: null, reasoning: 'Need the form fields.',
      toolCalls: [{ arguments: {}, toolCallId: 'call_form', toolName: 'card_post' }] },
    { role: 'tool', content: 'Form saved.', toolCallId: 'call_form' }],
  model: 'deepseek-flash', requestId: 'tool-round', tools }))
  const second = requests[1]!.messages as Array<Record<string, unknown>>
  assert.equal(second[4]!.role, 'assistant')
  assert.equal(second[4]!.reasoning_content, 'Need the form fields.')
  assert.equal(second[5]!.role, 'tool')
  await drain(connector.stream({ messages: historical, model: 'deepseek-flash', requestId: 'non-thinking',
    reasoningEffort: 'none', tools }))
  const disabled = requests[2]!.messages as Array<Record<string, unknown>>
  assert.equal(disabled[1]!.role, 'assistant', 'non-thinking DeepSeek history keeps its original role')
})

test('Kimi derives its required Messages max_tokens from provider model metadata', async (t) => {
  mockPinnedFetch(t)
  const originalFetch = globalThis.fetch
  const requests: Array<{ url: string; body?: Record<string, unknown> }> = []
  globalThis.fetch = async (input, init) => {
    const url = input.toString()
    requests.push({ url, ...(init?.body ? { body: JSON.parse(String(init.body)) as Record<string, unknown> } : {}) })
    if (url.endsWith('/v1/models')) return new Response(JSON.stringify({ data: [{ id: 'kimi-for-coding', context_length: 1_048_576 }] }))
    return new Response(JSON.stringify({ content: [{ text: 'ok', type: 'text' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }))
  }
  try {
    const connector = createKimiConnector({ apiKey: 'key', baseUrl: 'https://api.kimi.com/coding', provider: 'kimi' })
    const capability = await connector.getModelCapabilities('kimi-for-coding')
    assert.equal(capability.maxOutputTokens, 1_048_576)
    await connector.invoke({ maxOutputTokens: capability.maxOutputTokens, messages: [{ content: 'hi', role: 'user' }], model: 'kimi-for-coding', requestId: 'kimi' })
    assert.equal(requests[1]?.body?.max_tokens, 1_048_576)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('a transient Kimi metadata lookup is not cached and later resolves its provider limit', async (t) => {
  mockPinnedFetch(t)
  const originalFetch = globalThis.fetch
  let modelLookups = 0
  globalThis.fetch = async (input) => {
    const url = input.toString()
    if (url.endsWith('/v1/models')) {
      modelLookups += 1
      if (modelLookups === 1) throw new Error('ECONNRESET')
      return new Response(JSON.stringify({ data: [{ id: 'kimi-for-coding', context_length: 1_048_576 }] }))
    }
    throw new Error(`unexpected request: ${url}`)
  }
  try {
    const service = createInferenceService({
      apiKey: 'key', baseUrl: 'https://api.kimi.com/coding', provider: 'kimi',
    })
    await assert.rejects(service.getCapabilities('kimi-for-coding'), /temporarily unavailable/)
    const capability = await service.getCapabilities('kimi-for-coding')
    assert.equal(capability.effectiveSnapshot.maxOutputTokens, 1_048_576)
    assert.equal(modelLookups, 2)
  } finally {
    globalThis.fetch = originalFetch
  }
})


test('Kimi rejects malformed and missing model metadata without caching the failure', async (t) => {
  mockPinnedFetch(t)
  const originalFetch = globalThis.fetch
  const payloads = [
    'null',
    JSON.stringify({ data: {} }),
    JSON.stringify({ data: [] }),
  ]
  globalThis.fetch = async (input) => {
    assert.match(input.toString(), /\/v1\/models$/)
    const payload = payloads.shift()
    if (payload === undefined) throw new Error('unexpected metadata lookup')
    return new Response(payload)
  }
  try {
    const service = createInferenceService({
      apiKey: 'key', baseUrl: 'https://api.kimi.com/coding', provider: 'kimi',
    })
    await assert.rejects(service.getCapabilities('kimi-for-coding'), /metadata response is malformed/i)
    await assert.rejects(service.getCapabilities('kimi-for-coding'), /metadata response is malformed/i)
    await assert.rejects(service.getCapabilities('kimi-for-coding'), /configured model was not found/)
  } finally {
    globalThis.fetch = originalFetch
  }
})


test('DeepSeek finalization without tools still prepares historical context around replayed tool calls', async () => {
  const requests: Array<Record<string, unknown>> = []
  const connector = createOpenAiLikeConnector('deepseek', {
    apiKey: 'fixture', baseUrl: 'https://api.deepseek.com/v1', provider: 'deepseek',
  }, { pinnedFetchOptions: {
    fetchImpl: async (_url, init) => {
      const captured = JSON.parse(String(init.body)) as Record<string, unknown>
      requests.push(captured)
      const messages = captured.messages as Array<Record<string, unknown>>
      if (messages.some(message => message.role === 'assistant' && message.reasoning_content === undefined)) {
        return new Response(JSON.stringify({ error: { message: 'reasoning_content must be passed back' } }), { status: 400 })
      }
      return sse([{ choices: [{ delta: { content: 'Finished.' }, finish_reason: 'stop' }],
        usage: { completion_tokens: 1, prompt_tokens: 10, total_tokens: 11 } }])
    }, resolveHost: async () => ['1.1.1.1'],
  } })
  await drain(connector.stream({
    messages: [
      { role: 'assistant', content: 'Earlier dashboard update.', historicalContext: 'assistant' },
      { role: 'user', content: 'Finish the dashboard.' },
      { role: 'assistant', content: null, reasoning: 'Read the current dashboard.',
        toolCalls: [{ arguments: {}, toolCallId: 'call_read', toolName: 'dashboard_read' }] },
      { role: 'tool', content: 'Dashboard read.', toolCallId: 'call_read' },
    ], model: 'deepseek-flash', requestId: 'finalize-without-tools',
  }))
  const captured = requests[0]
  assert.equal(captured?.tools, undefined)
  const messages = captured?.messages as Array<Record<string, unknown>>
  assert.equal(messages[0]?.role, 'user')
  assert.equal(messages[2]?.role, 'assistant')
  assert.equal(messages[2]?.reasoning_content, 'Read the current dashboard.')
  assert.equal(messages[3]?.tool_call_id, 'call_read')
})

test('DeepSeek quotes prepared tool exchanges and terminal context without inventing reasoning', async () => {
  const requests: Array<Record<string, unknown>> = []
  const connector = createOpenAiLikeConnector('deepseek', {
    apiKey: 'fixture', baseUrl: 'https://api.deepseek.com/v1', provider: 'deepseek',
  }, { pinnedFetchOptions: {
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      requests.push(body)
      const messages = body.messages as Array<Record<string, unknown>>
      const paired = new Set<string>()
      for (const message of messages) {
        if (message.role === 'assistant') {
          if (typeof message.reasoning_content !== 'string') {
            return new Response('reasoning_content must be passed back', { status: 400 })
          }
          for (const call of message.tool_calls as Array<{ id: string }> ?? []) paired.add(call.id)
        }
        if (message.role === 'tool' && !paired.has(String(message.tool_call_id))) {
          return new Response('orphaned tool result', { status: 400 })
        }
      }
      return sse([{ choices: [{ delta: { content: 'Finished.' }, finish_reason: 'stop' }],
        usage: { completion_tokens: 1, prompt_tokens: 10, total_tokens: 11 } }])
    }, resolveHost: async () => ['1.1.1.1'],
  } })
  const prepared = [
    { arguments: { dashboardId: 'dashboard-1' }, toolCallId: 'prepared_read', toolName: 'dashboard_read' },
    { arguments: {}, toolCallId: 'prepared_status', toolName: 'dashboard_source_list' },
  ]
  const messages: ProviderMessage[] = [
    { role: 'user', content: 'Dodělej ten dashboard, prosím.' },
    { role: 'assistant', content: null, toolCalls: prepared },
    { role: 'tool', content: '{"title":"Reliability"}', toolCallId: 'prepared_read' },
    { role: 'tool', content: 'Sources read.', toolCallId: 'prepared_status' },
    { role: 'assistant', content: null, reasoning: 'Check the saved source.',
      toolCalls: [{ arguments: {}, toolCallId: 'prepared_read', toolName: 'dashboard_source_probe' }] },
    { role: 'tool', content: 'Healthy.', toolCallId: 'prepared_read' },
    { role: 'assistant', content: 'The source was saved.' },
    { role: 'user', content: 'Refresh it.' },
  ]
  const tools = [{ description: 'Read', inputSchema: { type: 'object' }, toolName: 'dashboard_read' }]
  for (const offeredTools of [tools, undefined]) {
    await drain(connector.stream({ messages, tools: offeredTools, model: 'deepseek-flash', requestId: 'prepared-history' }))
  }
  for (const body of requests) {
    const wire = body.messages as Array<Record<string, unknown>>
    assert.deepEqual(wire.map(message => message.role), ['user', 'user', 'user', 'user', 'assistant', 'tool', 'user', 'user'])
    const context = (index: number): unknown => JSON.parse(String(wire[index]!.content).split('\n').slice(1).join('\n'))
    assert.deepEqual(context(1), { content: null, toolCalls: prepared })
    assert.deepEqual(context(2), { toolCallId: 'prepared_read', content: '{"title":"Reliability"}' })
    assert.deepEqual(context(3), { toolCallId: 'prepared_status', content: 'Sources read.' })
    assert.equal(wire[4]!.reasoning_content, 'Check the saved source.')
    assert.equal(wire[5]!.tool_call_id, 'prepared_read')
    assert.equal(context(6), 'The source was saved.')
    assert.deepEqual(body.thinking, { type: 'enabled' })
  }
  assert.deepEqual(mapMessagesToOpenAi(messages).map(message => message.role),
    ['user', 'assistant', 'tool', 'tool', 'assistant', 'tool', 'assistant', 'user'])
})
