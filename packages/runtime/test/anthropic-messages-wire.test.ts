import assert from 'node:assert/strict'
import test from 'node:test'

import { createAnthropicMessagesConnector } from '../src/inference/connectors/anthropic-messages.js'
import { createConnectorRegistry } from '../src/inference/connectors/registry.js'
import type { ProviderInvocationRequest, ProviderMessage } from '../src/inference/types.js'

/**
 * The `anthropic-messages` lane: Claude through Ledger's
 * `/v1/:serviceId/messages` route, with the request bytes a provider's prompt
 * cache needs (docs/plans/2026-09-29-prepared-runs/prompt-layout.md → "Cache
 * markers per request shape").
 */

const ANCHOR = 'You are a helpful agent.'
const LEDGER = 'https://ledger.unlikeotherai.com/v1/anthropic'
// The pinned transport vets the host before it dials; the test answers the
// resolution so it never touches DNS, and the wire is the stubbed fetch.
const transport = { resolveHost: async () => ['8.8.8.8'] }

type Block = { type: string; text?: string; cache_control?: unknown; source?: unknown }
type Captured = {
  body: {
    max_tokens?: number
    messages: Array<{ role: string; content: string | Block[] }>
    model: string
    stream?: boolean
    system?: Block[] | string
    thinking?: unknown
  }
  headers: Record<string, string>
  url: string
}

const streamed = (events: unknown[]): Response => new Response(
  events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
  { headers: { 'Content-Type': 'text/event-stream' } },
)

const withFetch = async (
  answer: () => Response,
  run: (captured: Captured[]) => Promise<void>,
): Promise<void> => {
  const captured: Captured[] = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    captured.push({
      body: JSON.parse(String(init?.body)) as Captured['body'],
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      url: url.toString(),
    })
    return answer()
  }) as typeof fetch
  try {
    await run(captured)
  } finally {
    globalThis.fetch = originalFetch
  }
}

const conversation: ProviderMessage[] = [
  { role: 'system', content: ANCHOR },
  { role: 'user', content: 'first question' },
  { role: 'assistant', content: 'first answer' },
  { role: 'system', content: 'Current date and time: 2026-09-29T20:00:00.000Z' },
  { role: 'user', content: 'second question' },
]

const request = (over: Partial<ProviderInvocationRequest> = {}): ProviderInvocationRequest => ({
  maxOutputTokens: 4096,
  messages: conversation,
  model: 'claude-sonnet-5',
  promptCacheKey: 'stable-key',
  requestId: 'req-1',
  ...over,
})

const marks = (body: Captured['body']): string[] => [
  ...(Array.isArray(body.system) ? body.system.flatMap((block) => (block.cache_control ? [`system:${block.text}`] : [])) : []),
  ...body.messages.flatMap((message) => Array.isArray(message.content)
    ? message.content.flatMap((block) => (block.cache_control ? [block.text ?? block.type] : []))
    : []),
]

test('the registry serves the lane', async () => {
  const connector = createConnectorRegistry().getConfigured({
    apiKey: 'lk_nessie', baseUrl: LEDGER, provider: 'anthropic-messages',
  })
  assert.equal(connector.provider, 'anthropic-messages')
  assert.equal((await connector.getProviderMeta()).displayName, 'Anthropic Messages')
})

test('the lane posts to Ledger’s messages route as the Ledger bearer, through the pinned transport', async () => {
  await withFetch(
    () => new Response(JSON.stringify({ content: [{ type: 'text', text: 'hello' }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 1 } })),
    async (captured) => {
      const resolved: string[] = []
      const connector = createAnthropicMessagesConnector(
        { apiKey: 'lk_nessie', baseUrl: LEDGER },
        { transport: { resolveHost: async (hostname) => { resolved.push(hostname); return ['8.8.8.8'] } } },
      )
      const result = await connector.invoke(request({ requestHeaders: { 'X-Nessie-Context': 'signed' } }))
      assert.deepEqual(resolved, ['ledger.unlikeotherai.com'], 'the host is vetted before the dial')
      assert.equal(result.outputText, 'hello')
      assert.equal(result.invocation.provider, 'anthropic-messages')
      const [call] = captured
      assert.equal(call?.url, `${LEDGER}/messages`)
      assert.equal(call?.headers.authorization, 'Bearer lk_nessie')
      assert.equal(call?.headers['anthropic-version'], '2023-06-01')
      assert.equal(call?.headers['x-nessie-context'], 'signed')
      assert.equal(call?.headers['x-api-key'], undefined, 'Ledger routes on the bearer; the provider key is Ledger’s')
      assert.equal(call?.body.model, 'claude-sonnet-5')
      assert.equal(call?.body.max_tokens, 4096)
    },
  )
})

test('with the layout’s breakpoints the request carries all three: anchor, conversation end, last message', async () => {
  await withFetch(
    () => new Response(JSON.stringify({ content: [], stop_reason: 'end_turn', usage: {} })),
    async (captured) => {
      const connector = createAnthropicMessagesConnector({ apiKey: 'lk_nessie', baseUrl: LEDGER }, { transport })
      // The layout places them (`layoutPrompt`); the stage hands them over.
      await connector.invoke(request({ cacheBreakpoints: [0, 2] }))
      const body = captured[0]!.body
      const marked = marks(body)
      assert.equal(marked.length, 3)
      assert.equal(marked[0], `system:${ANCHOR}`)
      assert.equal(marked[1], 'first answer', 'the end of the conversation the run opened with')
      // The run's own context joins the last block; the breakpoint ends it.
      assert.ok(marked[2]?.endsWith('second question'))
      assert.deepEqual(body.messages.map((message) => message.role), ['user', 'assistant', 'user'])
      assert.deepEqual(body.thinking, { type: 'disabled' })
    },
  )
})

test('without a cache key nothing is marked', async () => {
  await withFetch(
    () => new Response(JSON.stringify({ content: [], stop_reason: 'end_turn', usage: {} })),
    async (captured) => {
      const connector = createAnthropicMessagesConnector({ apiKey: 'lk_nessie', baseUrl: LEDGER }, { transport })
      await connector.invoke(request({ promptCacheKey: undefined }))
      assert.deepEqual(marks(captured[0]!.body), [])
      assert.equal(typeof captured[0]!.body.system, 'string')
    },
  )
})

test('a user turn’s images ride as base64 image blocks after its text', async () => {
  await withFetch(
    () => new Response(JSON.stringify({ content: [], stop_reason: 'end_turn', usage: {} })),
    async (captured) => {
      const connector = createAnthropicMessagesConnector({ apiKey: 'lk_nessie', baseUrl: LEDGER }, { transport })
      const capabilities = await connector.getModelCapabilities('claude-sonnet-5')
      assert.equal(capabilities.supportsVision, true)
      await connector.invoke(request({
        messages: [
          { role: 'system', content: ANCHOR },
          { role: 'user', content: 'what is this?', images: [{ dataBase64: 'AAEC', mime: 'image/png' }] },
        ],
        promptCacheKey: undefined,
      }))
      const [turn] = captured[0]!.body.messages
      assert.deepEqual(turn?.content, [
        { type: 'text', text: 'what is this?' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAEC' } },
      ])
    },
  )
})

test('a streamed answer keeps the cache reads message_start reported after message_delta’s output count', async () => {
  await withFetch(
    () => streamed([
      { type: 'message_start', message: { usage: { input_tokens: 12, cache_read_input_tokens: 900, cache_creation_input_tokens: 40, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'cached' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 35 } },
      { type: 'message_stop' },
    ]),
    async (captured) => {
      const connector = createAnthropicMessagesConnector({ apiKey: 'lk_nessie', baseUrl: LEDGER }, { transport })
      const stream = connector.stream!(request())
      let next = await stream.next()
      while (!next.done) next = await stream.next()
      assert.equal(captured[0]!.body.stream, true)
      assert.equal(next.value.outputText, 'cached')
      assert.deepEqual(next.value.invocation.usage, {
        cacheReadTokens: 900,
        cacheWriteTokens: 40,
        inputTokens: 12,
        outputTokens: 35,
        totalTokens: 987,
      })
    },
  )
})

test('a direct base URL authenticates with the provider’s own header on its /v1/messages path', async () => {
  await withFetch(
    () => new Response(JSON.stringify({ content: [], stop_reason: 'end_turn', usage: {} })),
    async (captured) => {
      const connector = createAnthropicMessagesConnector({ apiKey: 'sk-ant', baseUrl: 'https://api.anthropic.com' }, { transport })
      await connector.invoke(request())
      assert.equal(captured[0]?.url, 'https://api.anthropic.com/v1/messages')
      assert.equal(captured[0]?.headers['x-api-key'], 'sk-ant')
      assert.equal(captured[0]?.headers.authorization, undefined)
    },
  )
})

test('the lane refuses to exist without a key and refuses a request without a model', async () => {
  assert.throws(() => createAnthropicMessagesConnector({ provider: 'anthropic-messages' } as never), /no API key/)
  const connector = createAnthropicMessagesConnector({ apiKey: 'lk_nessie', baseUrl: LEDGER }, { transport })
  await assert.rejects(connector.invoke(request({ model: undefined as never })), /needs a model name/)
})
