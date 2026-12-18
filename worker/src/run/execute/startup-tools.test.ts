import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS, MEMORY_SAVE_TOOL_ID } from '@nessie/runtime'

import type { McpToolset } from '../mcp-toolset.js'
import { createRunToolCatalog } from '../tool-catalog-adapter.js'
import { HELPING_HAND_TOOL_IDS } from '../tool-policy.js'
import { holdStartupTools } from './startup-tools.js'

const started = (contextWindowTokens: number, liveRequester: boolean, held = BUILTIN_TOOL_DEFINITIONS) => {
  const catalog = createRunToolCatalog({ builtins: held, executorDescriptors: [], contextWindowTokens,
    mcpToolset: { entries: [] } as unknown as McpToolset })
  holdStartupTools(catalog, { liveRequester })
  return catalog
}
const HELPING = [MEMORY_SAVE_TOOL_ID, ...HELPING_HAND_TOOL_IDS]

test('a person talking to the agent finds memory, help and the report offer loaded', () => {
  const { activeIds } = started(128_000, true).snapshot()
  for (const id of ['memory_search', 'system_tool_feedback', ...HELPING]) assert.ok(activeIds.includes(id), id)
})

test('nobody there: none of them is loaded', () => {
  const { activeIds } = started(128_000, false).snapshot()
  assert.ok(activeIds.includes('system_tool_feedback'))
  for (const id of HELPING) assert.ok(!activeIds.includes(id), id)
})

test('a small model keeps what it already held, and loads the rest when it needs it', () => {
  const catalog = started(10_000, true)
  assert.ok(catalog.isActive('memory_search'))
  const left = HELPING.filter((id) => !catalog.isActive(id))
  assert.ok(left.length > 0, 'the window is too small for all of them')
  for (const id of left) assert.equal(catalog.execute({ action: 'load', operationIds: [id] }).success, true, id)
})

test('an operation the run withheld is not brought back', () => {
  const held = BUILTIN_TOOL_DEFINITIONS.filter((tool) => !HELPING_HAND_TOOL_IDS.has(tool.id))
  const catalog = started(128_000, true, held)
  for (const id of HELPING_HAND_TOOL_IDS) assert.equal(catalog.hasOperation(id), false, id)
  assert.ok(catalog.isActive(MEMORY_SAVE_TOOL_ID))
})
