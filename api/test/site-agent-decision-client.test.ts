import assert from 'node:assert/strict'
import test from 'node:test'
import type { InferenceRequest, LedgerAttribution, LedgerInvocation } from '@nessie/runtime'
import { createSiteAgentDecisionClient } from '../src/services/site-agent-decision-client.js'

test('native decisions sign the fresh attribution and persist actual provider usage', async () => {
  const requests: InferenceRequest[] = []
  const records: Array<{ invocations: LedgerInvocation[]; attribution: LedgerAttribution }> = []
  const signed: LedgerAttribution[] = []
  let closed = false
  const client = createSiteAgentDecisionClient({ provider: 'deepseek', modelName: 'deepseek-chat' }, {
    requestHeaders: async (attribution) => { signed.push(attribution); return { 'x-fixture-delegation': 'fresh' } },
    recordUsage: async (invocations, attribution) => { records.push({ invocations, attribution }) },
  }, {
    close: () => { closed = true },
    run: async (request) => {
      requests.push(request)
      return { provider: 'deepseek', model: 'deepseek-chat', requestId: 'synthetic-request',
        finishReason: 'tool-call', outputText: '',
        toolCalls: [{ toolCallId: 'synthetic-call', toolName: 'page_inspect', arguments: {} }],
        invocations: [{ invocationId: 'synthetic-invocation', requestId: 'synthetic-request',
          provider: 'deepseek', model: 'deepseek-chat', operationType: 'chat', latencyMs: 5,
          usage: { inputTokens: 37, outputTokens: 11, totalTokens: 48 } }],
      }
    },
  })
  const usage: LedgerAttribution = { organizationId: 'synthetic-org', teamId: 'synthetic-team',
    userId: 'synthetic-person', actorId: 'synthetic-person', agentId: 'synthetic-agent',
    runId: 'synthetic-run', systemComponent: 'site-agent-pilot' }
  const messages = [{ role: 'user' as const, content: 'Read the visible page.' }]
  const tools = [{ toolName: 'page_inspect', description: 'Inspect', inputSchema: { type: 'object' } }]
  try {
    const result = await client.decide(messages, tools, usage)
    assert.deepEqual(requests, [{ messages, tools, toolChoice: 'required', maxOutputTokens: 2_000,
      requestHeaders: { 'x-fixture-delegation': 'fresh' } }])
    assert.equal(result.toolCalls[0]!.toolName, 'page_inspect')
    assert.deepEqual(result.toolCalls[0]!.arguments, {})
    assert.deepEqual(signed, [usage])
    assert.equal(records.length, 1)
    assert.deepEqual(records[0]!.attribution, usage)
    assert.equal(records[0]!.invocations[0]!.usage.inputTokens, 37)
    assert.equal(records[0]!.invocations[0]!.usage.outputTokens, 11)
  } finally { client.close() }
  assert.equal(closed, true)
})
