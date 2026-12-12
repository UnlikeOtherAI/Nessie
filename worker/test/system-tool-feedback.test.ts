import assert from 'node:assert/strict'
import test from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { SYSTEM_TOOL_FEEDBACK_INSTRUCTION } from '@nessie/schemas'
import { resolveAgentTools } from '../src/run/tool-policy.js'
import { clientsReplyRunHolds, clientsReplyRunRefusal } from '../src/run/execute/clients-reply-setup.js'
import { internalEventRunHolds } from '../src/run/execute/internal-event-run-setup.js'
import { AGENT_BEHAVIOR_INSTRUCTIONS } from '../src/run/execute/agent-behavior-prompt.js'
import { HISTORY_LOOKUP_TOOL_IDS } from '../src/run/history-lookup.js'
import { createRunToolCatalog } from '../src/run/tool-catalog-adapter.js'
import type { InternalEventDefinition } from '@nessie/schemas'

test('every agent intrinsically holds procedure feedback despite registry switches and policy deny', () => {
  for (const kind of ['shared', 'personal_assistant'] as const) {
    const resolved = resolveAgentTools(new Set(), BUILTIN_TOOL_DEFINITIONS,
      { system_tool_feedback: false }, null, kind)
    assert.ok(resolved.allowedIds.has('system_tool_feedback'))
  }
  assert.ok(clientsReplyRunHolds('system_tool_feedback'))
  assert.equal(clientsReplyRunRefusal('system_tool_feedback', { actionContext: { purpose: 'clients.reply' } }), null)
  assert.ok(internalEventRunHolds({ trust: 'untrusted', result: null, toolCategories: {} } as InternalEventDefinition,
    'system_tool_feedback'))
  assert.ok(!clientsReplyRunHolds('connector_instance_create'))
  assert.ok(HISTORY_LOOKUP_TOOL_IDS.includes('system_tool_feedback'))
  assert.equal(AGENT_BEHAVIOR_INSTRUCTIONS.filter((line) => line === SYSTEM_TOOL_FEEDBACK_INSTRUCTION).length, 1)
  assert.match(SYSTEM_TOOL_FEEDBACK_INSTRUCTION, /procedures only.*never users.*company-proprietary/)
})

test('limited generic-worker capability and operation selection retains only the narrow feedback exception', () => {
  const catalog = createRunToolCatalog({
    builtins: BUILTIN_TOOL_DEFINITIONS,
    capabilityIds: new Set(['nonexistent']), selectedOperationIds: new Set(['nonexistent']),
    mcpToolset: { entries: [] } as never, executorDescriptors: [],
  })
  assert.ok(catalog.hasOperation('system_tool_feedback'))
  assert.ok(!catalog.hasOperation('connector_instance_create'))
  assert.equal(catalog.execute({ action: 'load', operationIds: ['system_tool_feedback'] }).success, true)
  assert.ok(catalog.snapshot().descriptors.some((tool) => tool.toolName === 'system_tool_feedback'))
})
