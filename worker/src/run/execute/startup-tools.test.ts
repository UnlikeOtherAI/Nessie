import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS, LIVE_PROGRESS_START_TOOL_ID, MEMORY_SAVE_TOOL_ID } from '@nessie/runtime'
import { CODE_REVIEWS_READ_TOOL_ID } from '@nessie/schemas'

import type { McpToolset } from '../mcp-toolset.js'
import { createRunToolCatalog } from '../tool-catalog-adapter.js'
import { HELPING_HAND_TOOL_IDS } from '../tool-policy.js'
import { holdStartupTools, offerConversationMove, TICKET_WORK_STARTUP_TOOL_IDS } from './startup-tools.js'

const started = (contextWindowTokens: number, liveRequester: boolean, held = BUILTIN_TOOL_DEFINITIONS,
  ticketWork = false) => {
  const catalog = createRunToolCatalog({ builtins: held, executorDescriptors: [], contextWindowTokens,
    mcpToolset: { entries: [] } as unknown as McpToolset })
  holdStartupTools(catalog, { liveRequester, ticketWork })
  return catalog
}
const HELPING = [MEMORY_SAVE_TOOL_ID, ...HELPING_HAND_TOOL_IDS, 'kelpie_browsers', LIVE_PROGRESS_START_TOOL_ID,
  CODE_REVIEWS_READ_TOOL_ID]

test('a person talking to the agent finds memory, help, the report offer, live progress and code reviews loaded', () => {
  const { activeIds } = started(128_000, true).snapshot()
  for (const id of ['memory_search', 'system_tool_feedback', ...HELPING]) assert.ok(activeIds.includes(id), id)
})

test('nobody there: none of them is loaded', () => {
  const { activeIds } = started(128_000, false).snapshot()
  assert.ok(activeIds.includes('system_tool_feedback'))
  for (const id of HELPING) assert.ok(!activeIds.includes(id), id)
})

test('a run on a ticket starts with the ticket and coding-session tools, and no other run does', () => {
  const onTicket = started(128_000, false, BUILTIN_TOOL_DEFINITIONS, true)
  const elsewhere = started(128_000, false)
  for (const id of TICKET_WORK_STARTUP_TOOL_IDS) {
    assert.ok(onTicket.isActive(id), id)
    assert.equal(elsewhere.isActive(id), false, id)
  }
  const withheld = started(128_000, false, BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.id !== 'dev_thread_start'), true)
  assert.equal(withheld.hasOperation('dev_thread_start'), false, 'a tool the run may not use is not brought back')
  assert.ok(withheld.isActive('dev_thread_read'))
})

test('a small model keeps what it already held, and loads the rest when it needs it', () => {
  const catalog = started(10_000, true)
  assert.ok(catalog.isActive('memory_search'))
  const left = HELPING.filter((id) => !catalog.isActive(id))
  assert.ok(left.length > 0, 'the window is too small for all of them')
  // Reading code reviews is larger than all the room this model has for schemas: `capability_use` does it instead.
  const fits = left.filter((id) => id !== CODE_REVIEWS_READ_TOOL_ID)
  for (const id of fits) assert.equal(catalog.execute({ action: 'load', operationIds: [id] }).success, true, id)
  assert.equal(started(16_384, true).execute({ action: 'load', operationIds: [CODE_REVIEWS_READ_TOOL_ID] }).success, true)
})

test('an operation the run withheld is not brought back', () => {
  const held = BUILTIN_TOOL_DEFINITIONS.filter((tool) => !HELPING_HAND_TOOL_IDS.has(tool.id) && tool.id !== 'kelpie_browsers')
  const catalog = started(128_000, true, held)
  for (const id of [...HELPING_HAND_TOOL_IDS, 'kelpie_browsers']) assert.equal(catalog.hasOperation(id), false, id)
  assert.ok(catalog.isActive(MEMORY_SAVE_TOOL_ID))
})

test('only a live turn offered a permitted move starts with that schema', () => {
  const move = 'agent_conversation_move'
  const catalog = started(128_000, true)
  offerConversationMove(catalog, true, false)
  offerConversationMove(catalog, false, true)
  assert.equal(catalog.isActive(move), false)
  offerConversationMove(catalog, true, true)
  assert.equal(catalog.isActive(move), true)
  const withheld = started(128_000, true, BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.id !== move))
  offerConversationMove(withheld, true, true)
  assert.equal(withheld.hasOperation(move), false)
})

test('adding Move after a launch preserves every active operation even in a tight schema budget', () => {
  for (const window of [10_000, 16_384, 24_576]) {
    const catalog = started(window, true)
    assert.ok(catalog.execute({ action: 'load', operationIds: ['create_goal'] }).success)
    const { activeIds } = catalog.snapshot()
    offerConversationMove(catalog, true, true)
    for (const id of activeIds) assert.ok(catalog.isActive(id), id)
    if (window === 24_576) assert.ok(catalog.isActive('agent_conversation_move'))
  }
})
