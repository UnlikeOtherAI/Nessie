import assert from 'node:assert/strict'
import test from 'node:test'
import type { SiteAgentChatInput } from '@nessie/schemas'
import { buildSiteAgentModelTools } from '../src/services/site-agent-model-tools.js'

const input: SiteAgentChatInput = { messages: [{ role: 'user', content: 'Read stock.' }], page: {
  instanceId: '11111111-1111-4111-8111-111111111111', epoch: '22222222-2222-4222-8222-222222222222',
  routeTemplate: '/', title: 'Inventory', text: 'Stock', capabilityFingerprint: 'a'.repeat(64),
  capabilityStatus: 'ready', tools: [
    { name: 'page_inspect', description: 'Inspect', inputSchema: { type: 'object' } },
    { name: 'page_tool_execute', description: 'Execute', inputSchema: { type: 'object' } },
  ], capabilities: [{ ref: 'current-ref', name: 'inventory.read', description: 'Read stock',
    inputSchema: { type: 'object', properties: { item: { type: 'string' } }, required: ['item'] } }],
} }
const call = (toolName: string, args: Record<string, unknown> = {}) => [
  { toolCallId: 'synthetic-call', toolName, arguments: args },
]

test('native selection uses the current binding and original input schema without model-supplied metadata', () => {
  const decision = buildSiteAgentModelTools(input, false)
  assert.deepEqual(decision.tools.find((tool) => tool.toolName === 'native_0')!.inputSchema,
    input.page.capabilities[0]!.inputSchema)
  assert.equal(decision.tools.some((tool) => tool.toolName === 'page_tool_execute'), false)
  assert.deepEqual(decision.answer(call('native_0', { item: 'flour' }), '', 'tool-call'), {
    reply: '', action: { name: 'page_tool_execute', arguments: { ref: 'current-ref',
      capabilityFingerprint: 'a'.repeat(64), arguments: { item: 'flour' } } },
  })
  assert.throws(() => decision.answer(call('page_tool_execute', { ref: 'invented' }), ''))
  assert.throws(() => decision.answer(call('native_1'), ''))
  assert.throws(() => buildSiteAgentModelTools({ ...input, page: { ...input.page,
    capabilityStatus: 'unavailable' } }, false).answer(call('native_0'), ''))
  assert.throws(() => buildSiteAgentModelTools({ ...input, page: { ...input.page,
    tools: input.page.tools.filter((tool) => tool.name !== 'page_tool_execute') } }, false).answer(call('native_0'), ''))
})

test('ambiguous, truncated, mixed and action-smuggling responses never dispatch', () => {
  const decision = buildSiteAgentModelTools(input, false)
  for (const reason of ['length', 'content-filter', 'error']) {
    assert.throws(() => decision.answer(call('page_inspect'), '', reason))
  }
  assert.throws(() => decision.answer([], ''))
  assert.throws(() => decision.answer([...call('page_inspect'), ...call('native_0')], ''))
  assert.throws(() => decision.answer(call('page_inspect'), 'Unbound text'))
  assert.throws(() => decision.answer(call('finish_turn', { reply: 'done', turnState: 'complete',
    action: { name: 'page_click', arguments: { ref: 'hidden' } } }), ''))
  assert.throws(() => decision.answer(call('finish_turn', { reply: 'done', turnState: 'complete',
    procedureCandidate: 'Not a teacher' }), ''))
  assert.deepEqual(decision.answer(call('finish_turn', { reply: 'Which item?', turnState: 'needs_input' }), ''),
    { reply: 'Which item?', turnState: 'needs_input' })
})

test('partial page scans expose only scoped application tools with their current binding', () => {
  const scoped = { ...input.page.capabilities[0]!, ref: 'scoped-ref', scope: { ref: 'scope-1', name: 'Board' } }
  const partial = { ...input, page: { ...input.page, capabilityStatus: 'truncated' as const,
    capabilities: [...input.page.capabilities, scoped] } }
  const decision = buildSiteAgentModelTools(partial, false)
  assert.equal(decision.tools.filter(tool => tool.toolName.startsWith('native_')).length, 1)
  assert.deepEqual(decision.answer(call('native_0', { item: 'flour' }), ''), {
    reply: '', action: { name: 'page_tool_execute', arguments: { ref: 'scoped-ref',
      capabilityFingerprint: input.page.capabilityFingerprint, arguments: { item: 'flour' } } },
  })
  assert.throws(() => decision.answer(call('native_1'), ''))
  assert.throws(() => buildSiteAgentModelTools({ ...partial, page: { ...partial.page,
    capabilityStatus: 'unavailable' } }, false).answer(call('native_0'), ''))
})
