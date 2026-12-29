import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BUILTIN_TOOL_DEFINITIONS,
  PROJECT_DRIVE_GET_TOOL_ID,
  PROJECT_DRIVE_SET_TOOL_ID,
} from '@nessie/runtime'
import {
  effectiveAutonomousDriveParallel,
  PROJECT_AUTONOMOUS_DRIVE_DEFAULT_PARALLEL,
  PROJECT_AUTONOMOUS_DRIVE_MAX_PARALLEL_LIMIT,
  ProjectAutonomousDriveSetBodySchema,
} from '@nessie/schemas'

import { resolveWithheldRunToolIds } from '../run/execute/run-tool-admission.js'
import { holdStartupTools } from '../run/execute/startup-tools.js'
import type { McpToolset } from '../run/mcp-toolset.js'
import { createRunToolCatalog } from '../run/tool-catalog-adapter.js'

test('effectiveAutonomousDriveParallel maps modes and explicit caps safely', () => {
  assert.equal(effectiveAutonomousDriveParallel('off', null), 0)
  assert.equal(effectiveAutonomousDriveParallel('off', 8), 0)
  assert.equal(effectiveAutonomousDriveParallel('steady', null), PROJECT_AUTONOMOUS_DRIVE_DEFAULT_PARALLEL.steady)
  assert.equal(effectiveAutonomousDriveParallel('high', null), PROJECT_AUTONOMOUS_DRIVE_DEFAULT_PARALLEL.high)
  assert.equal(effectiveAutonomousDriveParallel('max', null), PROJECT_AUTONOMOUS_DRIVE_DEFAULT_PARALLEL.max)
  assert.equal(effectiveAutonomousDriveParallel('steady', 1), 1)
  assert.equal(effectiveAutonomousDriveParallel('high', 6), 6)
  assert.equal(effectiveAutonomousDriveParallel('max', 99), PROJECT_AUTONOMOUS_DRIVE_MAX_PARALLEL_LIMIT)
})

test('ProjectAutonomousDriveSetBodySchema validates modes and bounds', () => {
  const valid = ProjectAutonomousDriveSetBodySchema.safeParse({
    agentId: '11111111-1111-4111-8111-111111111111',
    mode: 'max',
    maxParallel: 6,
    note: 'Push ERP hard today',
  })
  assert.equal(valid.success, true)

  const outOfRange = ProjectAutonomousDriveSetBodySchema.safeParse({
    agentId: '11111111-1111-4111-8111-111111111111',
    mode: 'high',
    maxParallel: 17,
  })
  assert.equal(outOfRange.success, false)
})

test('project_drive_set is withheld from ticket.work and background runs but admitted for live chat', () => {
  const base = { clientsChannels: true, isHandoffTurn: false, todosEnabled: true, tablesEnabled: true }
  const liveChat = resolveWithheldRunToolIds({ ...base, liveRequester: true, ticketWork: false })
  assert.equal(liveChat.has(PROJECT_DRIVE_SET_TOOL_ID), false)
  assert.equal(liveChat.has(PROJECT_DRIVE_GET_TOOL_ID), false)

  const background = resolveWithheldRunToolIds({ ...base, liveRequester: false, ticketWork: false })
  assert.equal(background.has(PROJECT_DRIVE_SET_TOOL_ID), true)
  assert.equal(background.has(PROJECT_DRIVE_GET_TOOL_ID), false)

  const ticketWork = resolveWithheldRunToolIds({ ...base, liveRequester: true, ticketWork: true })
  assert.equal(ticketWork.has(PROJECT_DRIVE_SET_TOOL_ID), true)
  assert.equal(ticketWork.has(PROJECT_DRIVE_GET_TOOL_ID), false)
})

test('holdStartupTools preloads project drive tools only for live chat with a ticket trigger', () => {
  const withoutTrigger = createRunToolCatalog({
    builtins: BUILTIN_TOOL_DEFINITIONS,
    executorDescriptors: [],
    contextWindowTokens: 128_000,
    mcpToolset: { entries: [] } as unknown as McpToolset,
  })
  holdStartupTools(withoutTrigger, { liveRequester: true, hasTicketTrigger: false })
  assert.equal(withoutTrigger.isActive(PROJECT_DRIVE_SET_TOOL_ID), false)
  assert.equal(withoutTrigger.isActive(PROJECT_DRIVE_GET_TOOL_ID), false)

  const withTrigger = createRunToolCatalog({
    builtins: BUILTIN_TOOL_DEFINITIONS,
    executorDescriptors: [],
    contextWindowTokens: 128_000,
    mcpToolset: { entries: [] } as unknown as McpToolset,
  })
  holdStartupTools(withTrigger, { liveRequester: true, hasTicketTrigger: true })
  assert.equal(withTrigger.isActive(PROJECT_DRIVE_SET_TOOL_ID), true)
  assert.equal(withTrigger.isActive(PROJECT_DRIVE_GET_TOOL_ID), true)
})
