import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { createOpenAiLikeConnector } from '../src/inference/connectors/openai.js'
import { serializeProviderWire } from '../src/inference/connectors/provider-wire.js'
import type { ProviderInvocationRequest } from '../src/inference/types.js'
import { beforeEach as beforeInferenceTest } from 'node:test'
import { mockInferenceTransport } from './mock-inference-transport.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(mockInferenceTransport)

test('wire receipts hash exactly serialized payload without retaining sensitive contents', () => {
  const request: ProviderInvocationRequest = { requestId: 'r', model: 'm', messages: [], metadata: { correlation: 'c' } }
  const body = { model: 'm', messages: [{ role: 'system', content: 'private anchor' },
    { role: 'user', content: '秘密 payload' }], tools: [{ name: 'read', schema: { type: 'object' } }] }
  const wire = serializeProviderWire(request, body, 'openai_chat')
  const receipt = request.metadata!.providerWire as Record<string, unknown>
  assert.equal(receipt.payloadHash, createHash('sha256').update(wire, 'utf8').digest('hex'))
  assert.equal(receipt.payloadBytes, Buffer.byteLength(wire, 'utf8'))
  assert.equal(receipt.toolCount, 1)
  assert.equal(request.metadata!.correlation, 'c')
  assert.ok(!JSON.stringify(request.metadata).includes('private anchor'))
  const first = structuredClone(receipt)
  serializeProviderWire(request, { ...body, messages: [...body.messages].reverse() }, 'openai_chat')
  assert.notEqual((request.metadata!.providerWire as Record<string, unknown>).messageOrderHash, first.messageOrderHash)
  assert.equal((request.metadata!.providerWire as Record<string, unknown>).toolSchemaHash, first.toolSchemaHash)
})


test('transport receipt reflects the final chat body and reaches the invocation', async () => {
  const originalFetch = globalThis.fetch
  let actualBody = ''
  globalThis.fetch = (_url, init) => {
    actualBody = String(init?.body)
    return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: 'done' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 2 } }), { status: 200 }))
  }
  try {
    const connector = createOpenAiLikeConnector('openai', { provider: 'openai', apiKey: 'fixture', modelName: 'm' })
    const result = await connector.invoke({ requestId: 'wire', model: 'm', messages: [{ role: 'user', content: '原文' }] })
    const receipt = result.invocation.metadata!.providerWire as Record<string, unknown>
    assert.equal(receipt.payloadHash, createHash('sha256').update(actualBody).digest('hex'))
    assert.equal(receipt.protocol, 'openai_chat')
    assert.equal(result.invocation.usage.inputTokens, 10)
  } finally { globalThis.fetch = originalFetch }
})
