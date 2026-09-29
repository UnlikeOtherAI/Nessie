import assert from 'node:assert/strict'
import test from 'node:test'

import { AGENT_TOOL_POLICY_BATCH_LIMIT } from '@nessie/schemas'

import { BUILTIN_TOOL_DEFINITIONS } from '../src/index.js'

/**
 * The Designer grants a whole DeepCRM group in one call
 * (docs/plans/2026-09-28-deepcrm-agent-tools/grants-and-picker.md → "The
 * Designer's verbs"): `agent_tool_access_set` takes one registry id or up to
 * a hundred, never both — the worker's handler already enforces that — and
 * the schema the model reads must offer the batch, or the model can only ever
 * send one id and the handler's batch path is unreachable.
 */

const grantVerb = () => {
  const tool = BUILTIN_TOOL_DEFINITIONS.find(({ id }) => id === 'agent_tool_access_set')
  assert.ok(tool, 'the Designer\'s grant verb is a builtin')
  return tool
}

test('the grant verb offers one id or a batch of up to the policy batch limit', () => {
  const parameters = grantVerb().parameters as {
    properties: Record<string, { type?: string; items?: unknown; minItems?: number; maxItems?: number }>
    required: string[]
  }
  assert.equal(parameters.properties.toolRegistryEntryId?.type, 'string')
  assert.deepEqual(parameters.properties.toolRegistryEntryIds, {
    ...parameters.properties.toolRegistryEntryIds,
    type: 'array',
    items: { type: 'string' },
    minItems: 1,
    maxItems: AGENT_TOOL_POLICY_BATCH_LIMIT,
  })
  assert.equal(AGENT_TOOL_POLICY_BATCH_LIMIT, 100)
  assert.deepEqual(parameters.required, ['agentId', 'enabled'], 'neither id is required on its own')
})

test('the model is told to name exactly one of the two', () => {
  assert.match(grantVerb().description, /Name exactly one of toolRegistryEntryId \(one tool\) or toolRegistryEntryIds/)
})
