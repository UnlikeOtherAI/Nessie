import assert from 'node:assert/strict'
import test from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { NESSIE_SUPPORT_REPORT_INSTRUCTION, NESSIE_SUPPORT_REPORT_TOOL } from '@nessie/schemas'
import { resolveAgentTools } from '../src/run/tool-policy.js'
import { AGENT_BEHAVIOR_INSTRUCTIONS } from '../src/run/execute/agent-behavior-prompt.js'
import { createRunToolCatalog } from '../src/run/tool-catalog-adapter.js'

test('every agent holds the Nessie Support offer despite registry switches and a policy deny', () => {
  for (const kind of ['shared', 'personal_assistant'] as const) {
    const resolved = resolveAgentTools(new Set(), BUILTIN_TOOL_DEFINITIONS,
      { [NESSIE_SUPPORT_REPORT_TOOL]: false }, null, kind, { liveRequester: true })
    assert.ok(resolved.allowedIds.has(NESSIE_SUPPORT_REPORT_TOOL), kind)
  }
})

test('the Nessie Support offer needs a person talking to the agent, and a run can still withhold it', () => {
  const enabled = new Set([NESSIE_SUPPORT_REPORT_TOOL])
  const unattended = resolveAgentTools(enabled, BUILTIN_TOOL_DEFINITIONS, null, null, 'shared')
  assert.ok(!unattended.allowedIds.has(NESSIE_SUPPORT_REPORT_TOOL))
  const withheld = resolveAgentTools(enabled, BUILTIN_TOOL_DEFINITIONS, null, null, 'shared',
    { liveRequester: true, withheldToolIds: new Set([NESSIE_SUPPORT_REPORT_TOOL]) })
  assert.ok(!withheld.allowedIds.has(NESSIE_SUPPORT_REPORT_TOOL))
})

test('a narrowed tool selection keeps the Nessie Support offer', () => {
  const catalog = createRunToolCatalog({
    builtins: BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.id === NESSIE_SUPPORT_REPORT_TOOL
      || tool.id === 'connector_instance_create'),
    selectedOperationIds: new Set(['nonexistent']),
    mcpToolset: { entries: [] } as never, executorDescriptors: [],
  })
  assert.ok(catalog.hasOperation(NESSIE_SUPPORT_REPORT_TOOL))
  assert.ok(!catalog.hasOperation('connector_instance_create'))
  assert.equal(catalog.execute({ action: 'load', operationIds: [NESSIE_SUPPORT_REPORT_TOOL] }).success, true)
})

test('every agent is told once how to offer a report', () => {
  assert.equal(AGENT_BEHAVIOR_INSTRUCTIONS.filter((line) => line === NESSIE_SUPPORT_REPORT_INSTRUCTION).length, 1)
  assert.match(NESSIE_SUPPORT_REPORT_INSTRUCTION, /nessie_report_offer/)
  assert.match(NESSIE_SUPPORT_REPORT_INSTRUCTION, /Never for grumbles/)
})
