import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS, STRUCTURALLY_APPROVAL_GATED_TOOL_IDS } from '@nessie/runtime'
import { CLIENTS_BATCH_PROPOSE_TOOL_ID, CLIENTS_TEMPLATE_LIST_TOOL_ID } from '@nessie/schemas'

import { buildClientsBatchApprovalHook } from '../src/run/execute/clients-batch-gate.js'
import { clientsReplyRunHolds } from '../src/run/execute/clients-reply-setup.js'

/*
 * The batch tool's gate (docs/standards/outreach.md → "Agent tools"): the
 * tool opens its own one card, so the family gate owns the call and never
 * turns it into a second, generic approval; a customer's wake never holds it.
 */

test('the batch gate owns clients_batch_propose and nothing else', async () => {
  const hook = buildClientsBatchApprovalHook()
  assert.deepEqual(await hook({ args: {}, toolName: CLIENTS_BATCH_PROPOSE_TOOL_ID }), { escalate: false })
  assert.equal(await hook({ args: {}, toolName: 'clients_text' }), null)
  assert.equal(await hook({ args: {}, toolName: CLIENTS_TEMPLATE_LIST_TOOL_ID }), null)
  assert.ok(STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(CLIENTS_BATCH_PROPOSE_TOOL_ID))
})

test('the batch tools are for a person’s ask, never a customer’s wake', () => {
  assert.equal(clientsReplyRunHolds(CLIENTS_BATCH_PROPOSE_TOOL_ID), false)
  assert.equal(clientsReplyRunHolds(CLIENTS_TEMPLATE_LIST_TOOL_ID), false)
  const propose = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === CLIENTS_BATCH_PROPOSE_TOOL_ID)
  const list = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === CLIENTS_TEMPLATE_LIST_TOOL_ID)
  assert.equal(propose?.safe, false)
  assert.equal(propose?.sharedAgentOnly, true)
  assert.equal(propose?.category, 'clients')
  assert.equal(list?.safe, true)
})
