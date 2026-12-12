import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { createInferenceService } from '../src/inference/service.js'
import { SYNTHETIC_PROTOCOL_BANK_SHA256,
  type ProviderProtocolCapture, type ProviderProtocolCaptureEvent } from '../src/inference/provider-protocol-capture.js'
import type { InferenceResult } from '../src/inference/types.js'
import { mockInferenceTransport } from './mock-inference-transport.js'

beforeEach(mockInferenceTransport)

for (const stream of [false, true]) {
  test(`the ${stream ? 'streaming' : 'nonstreaming'} transport never serializes its private diagnostic dependency`, async t => {
    const events: ProviderProtocolCaptureEvent[] = []
    const secret = 'SYNTHETIC_DIAGNOSTIC_PRIVATE_SENTINEL'
    let serializationAttempts = 0, dispatches = 0
    const capture: ProviderProtocolCapture & { privatePayload: string; toJSON: () => never } = {
      scope: 'agent-reliability-synthetic-bank-v1', bankSha256: SYNTHETIC_PROTOCOL_BANK_SHA256,
      toolNames: ['fixture_read'], privatePayload: secret,
      onEvent: event => { events.push(event) },
      toJSON: () => { serializationAttempts++; throw new Error('A private dependency was serialized') },
    }
    t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
      dispatches++
      const serialized = String(init.body)
      for (const privateValue of [secret, capture.scope, capture.bankSha256, 'providerProtocolCapture', 'onEvent']) {
        assert.equal(serialized.includes(privateValue), false)
      }
      const body = JSON.parse(serialized) as { model: string; stream?: boolean }
      const toolCalls = [{ id: 'synthetic-call', type: 'function',
        function: { name: 'fixture_read', arguments: '{}' } }]
      const usage = { prompt_tokens: 10, completion_tokens: 2 }
      return body.stream
        ? new Response(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: toolCalls.map(call => ({
          ...call, index: 0,
        })) }, finish_reason: 'tool_calls' }], usage })}\n\n` + 'data: [DONE]\n\n')
        : new Response(JSON.stringify({ model: body.model,
          choices: [{ message: { tool_calls: toolCalls }, finish_reason: 'tool_calls' }], usage }))
    })
    const service = createInferenceService({ provider: 'openai-compatible', serviceId: 'alibaba',
      modelName: 'qwen3.8-27b', baseUrl: 'https://ledger.unlikeotherai.com/v1/alibaba', apiKey: 'synthetic-key' })
    try {
      const request = { requestId: 'diagnostic-security', messages: [{ role: 'user' as const,
        content: 'Read the fictional fixture.' }], tools: [{ toolName: 'fixture_read', description: 'Synthetic read',
        inputSchema: { type: 'object', properties: {} } }], providerProtocolCapture: capture }
      let result: InferenceResult
      if (stream) {
        const response = service.stream!(request)
        let next = await response.next()
        while (!next.done) next = await response.next()
        result = next.value
      } else result = await service.run(request)

      assert.equal(dispatches, 1)
      assert.equal(serializationAttempts, 0)
      assert.deepEqual(result.toolCalls, [{ toolCallId: 'synthetic-call', toolName: 'fixture_read', arguments: {} }])
      assert.ok(events.some(event => event.type === 'tool_fragment' && event.argumentFragment === '{}'),
        'the local diagnostic dependency must reach its intended callback')
      assert.ok(events.some(event => event.type === 'terminal'))
      const receipt = JSON.stringify(result.invocations)
      for (const privateValue of [secret, capture.scope, capture.bankSha256, 'providerProtocolCapture', 'onEvent']) {
        assert.equal(receipt.includes(privateValue), false)
      }
    } finally { service.close() }
  })
}
