import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { ProviderMessage } from '@nessie/runtime'
import { ToolCircuitBreaker } from './circuit-breaker.js'
import { executeToolBatch, type ExecutedToolResult } from './tool-batch.js'
import { appendClosedToolExchange } from './loop-working-context.js'
import { buildModelPrompt } from './execute/prompt.js'
import { makeContext } from './execute/prompt.fixture.js'
import type { RunContext } from './execute/types.js'

test('completed persistence receipts reach the tool transcript while provider pairing stays exact', async () => {
  const persistedId = randomUUID()
  const providerId = 'provider-call-not-a-database-id'
  const batch = await executeToolBatch({
    callbacks: { onToolCallStart: async () => {}, onToolCallEnd: async () => persistedId },
    circuitBreaker: new ToolCircuitBreaker(), signatureCounts: new Map(),
    executeTool: async () => ({ success: true, inputSummary: 'Observed fixture', output: 'Observed value.' }),
    toolCalls: [{ toolCallId: providerId, toolName: 'web_fetch', arguments: {} }],
  })
  const messages: ProviderMessage[] = []
  appendClosedToolExchange(messages, batch.results, { toolCallReceipts: true })
  const toolMessage = messages[0]
  assert.ok(toolMessage?.role === 'tool')
  assert.equal(toolMessage.toolCallId, providerId, 'the provider call/result pair cannot be renamed')
  assert.equal(batch.results[0]?.toolCallRecordId, persistedId)
  assert.match(messages[0]?.content ?? '', new RegExp(`Persisted successful tool_call id: ${persistedId}`))
  const failed: ProviderMessage[] = []
  appendClosedToolExchange(failed, [{ ...batch.results[0]!, success: false }], { toolCallReceipts: true })
  assert.doesNotMatch(failed[0]?.content ?? '', /Persisted successful/)
})

test('only a worker-report run gets the tool_call id; every run keeps its retained-evidence reference', () => {
  const result: ExecutedToolResult = { toolCallId: 'provider-call', toolName: 'web_fetch', inputSummary: 'Observed fixture',
    output: 'Observed value.', success: true, toolCallRecordId: randomUUID(), evidenceRef: randomUUID() }
  const ordinary: ProviderMessage[] = []
  appendClosedToolExchange(ordinary, [result], { toolCallReceipts: false })
  // The handle leads, so a condensation's bounded preview of the result still shows it.
  assert.equal(ordinary[0]?.content, `[Retained evidence: ${result.evidenceRef}]\nObserved value.`)
  const worker: ProviderMessage[] = []
  appendClosedToolExchange(worker, [result], { toolCallReceipts: true })
  assert.equal(worker[0]?.content, `[Retained evidence: ${result.evidenceRef}]\nObserved value.`
    + `\n[Persisted successful tool_call id: ${result.toolCallRecordId}]`)
})

test('generic worker run evidence is reachable without changing the shared prompt anchor', () => {
  const context = makeContext('Research helper')
  context.run.id = randomUUID()
  const ordinary = buildModelPrompt([], context, 'Research the company.', null)
  context.workerAssignment = {} as RunContext['workerAssignment']
  const worker = buildModelPrompt([], context, 'Research the company.', null)
  assert.equal(worker[0]?.content, ordinary[0]?.content)
  const facts = worker.find(message => message.content?.includes('Your current run evidence is'))
  assert.ok(facts)
  assert.ok(facts.content?.includes(JSON.stringify({ kind: 'run', id: context.run.id })))
  assert.match(facts.content ?? '', /provider tool-call ids are different/)
  assert.match(facts.content ?? '', /does not itself verify an external effect/)
})
