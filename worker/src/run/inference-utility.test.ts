import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import { providerFailureDetails } from '@nessie/runtime'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'
import { runInferenceGraph } from './inference.js'
import { beforeEach as beforeInferenceTest } from 'node:test'
import { routeInferenceTo } from './inference-transport.fixture.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(routeInferenceTo(() => globalThis.fetch))

const organizationId = '11111111-1111-4111-8111-111111111111'
const actorContext: AuthorizedActionContext = {
  actor: { actorId: '33333333-3333-4333-8333-333333333333', actorType: 'user', roles: ['member'] },
  actionContext: { requestId: 'utility-mode' },
  tenant: { organizationId: parseOrganizationId(organizationId),
    teamId: parseTeamId('22222222-2222-4222-8222-222222222222') },
}

test('a cloud utility call requests non-streaming inference and returns its JSON', async () => {
  const originalFetch = globalThis.fetch
  let request: Record<string, unknown> | undefined
  globalThis.fetch = (async (_url, init) => {
    request = JSON.parse(String(init?.body)) as Record<string, unknown>
    return new Response(JSON.stringify({
      choices: [{ message: { role: 'assistant', content: '{"needsFollowUp":false,"reason":"Done"}' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    }))
  }) as typeof fetch
  try {
    const result = await runInferenceGraph({ $queryRaw: async () => [] } as unknown as PrismaClient, {
      actorContext, organizationId, stream: false, responseFormat: { type: 'json_object' },
      agent: { id: '44444444-4444-4444-8444-444444444444', model: 'model', provider: 'openai', routingProfileId: null },
      baseMessages: [{ role: 'user', content: 'Return the completion decision as JSON.' }],
      modelConfig: { apiKey: 'test', backends: [], baseUrl: 'https://provider.example/v1', maxTokens: 2048,
        modelName: 'model', provider: 'openai', temperature: 0.2 } as ModelConfig,
    })
    assert.equal(result.status, 'completed')
    assert.deepEqual(JSON.parse(result.finalAnswer!), { needsFollowUp: false, reason: 'Done' })
    assert.deepEqual(request?.response_format, { type: 'json_object' })
    assert.notEqual(request?.stream, true)
    assert.equal(request?.reasoning_effort, undefined)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('a response capped before visible writer output keeps its provider finish reason', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as { reasoning_effort?: string; response_format?: unknown }
    assert.equal(request.reasoning_effort, 'low')
    assert.deepEqual(request.response_format, { type: 'json_object' })
    return new Response('data: {"choices":[{"delta":{"reasoning_content":"synthetic"}}]}\n\n'
      + 'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n')
  })
  await assert.rejects(runInferenceGraph({ $queryRaw: async () => [] } as unknown as PrismaClient, {
    actorContext, organizationId, reasoningEffort: 'low', responseFormat: { type: 'json_object' },
    agent: { id: '44444444-4444-4444-8444-444444444444', model: 'model', provider: 'openai', routingProfileId: null },
    baseMessages: [{ role: 'user', content: 'Return one JSON object.' }],
    maxOutputTokensOverride: 1600,
    modelConfig: { apiKey: 'test', backends: [], baseUrl: 'https://provider.example/v1', maxTokens: 2048,
      modelName: 'model', provider: 'openai', temperature: 0.2 } as ModelConfig,
  }), (error: Error & { invocation?: { finishReason: string } }) => {
    assert.equal(providerFailureDetails(error)?.providerCode, 'inference_empty_output')
    assert.equal(error.invocation?.finishReason, 'length')
    assert.doesNotMatch(error.message, /synthetic/)
    return true
  })
})
