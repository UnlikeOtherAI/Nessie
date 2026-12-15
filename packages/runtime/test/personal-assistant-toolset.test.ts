import assert from 'node:assert/strict'
import test from 'node:test'

import { isPersonalAssistantToolEligible } from '@nessie/schemas'

import {
  BUILTIN_TOOL_DEFINITIONS,
  CAPABILITY_GRANT_DEFINITIONS,
  PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS,
  SYSTEM_TOOL_DEFINITIONS,
  TODO_TOOL_DEFINITIONS,
  agentHoldsExplicitBuiltin,
  explicitGrantKey,
} from '../src/index.js'

/**
 * The Personal Assistant holds eligible builtins by default. A tool can belong
 * to another kind of agent or require the assistant's own explicit grant.
 */

test('the Personal Assistant holds every builtin unless it declares an exclusion or its own grant', () => {
  const excluded = BUILTIN_TOOL_DEFINITIONS
    .filter((tool) => !PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS.has(tool.id))
  for (const tool of excluded) {
    assert.ok(
      tool.identityDelegatedOnly === true || tool.sharedAgentOnly === true
        || tool.requiresPersonalAssistantGrant === true,
      `${tool.id} is missing from the Personal Assistant's toolset without declaring why`,
    )
  }
  assert.equal(
    PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS.size + excluded.length,
    BUILTIN_TOOL_DEFINITIONS.length,
  )
  // Project and ticket work is the assistant's everyday job.
  for (const toolId of ['ticket_create', 'ticket_move', 'ticket_board_create', 'project_create', 'project_list']) {
    assert.ok(PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS.has(toolId), toolId)
  }
})

test('a new builtin is held by the Personal Assistant unless it declares otherwise', () => {
  assert.equal(isPersonalAssistantToolEligible({}), true)
  assert.equal(isPersonalAssistantToolEligible({ identityDelegatedOnly: true }), false)
  assert.equal(isPersonalAssistantToolEligible({ sharedAgentOnly: true }), false)
  assert.equal(isPersonalAssistantToolEligible({ requiresPersonalAssistantGrant: true }), false)
})

test('protected assistant tools stay denied until their own explicit grant', () => {
  const protectedTools = BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.requiresPersonalAssistantGrant)
  assert.ok(protectedTools.some((tool) => tool.id === 'retained_import_issuers_list'))
  for (const tool of protectedTools) {
    for (const toolPolicy of [null, { [explicitGrantKey(tool.id)]: false }]) {
      assert.equal(agentHoldsExplicitBuiltin({ agentKind: 'personal_assistant', toolPolicy }, tool.id), false, tool.id)
    }
    assert.equal(agentHoldsExplicitBuiltin({ agentKind: 'personal_assistant',
      toolPolicy: { [explicitGrantKey(tool.id)]: true } }, tool.id), true, tool.id)
  }
})

test('a registry row that is no callable tool is not the Personal Assistant’s', () => {
  // The API resolves `heldByPersonalAssistant` from this set for every row of
  // `/api/v1/integrations/tools`, which also carries capability grants and workflow-only steps.
  const callable = new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id))
  for (const tool of SYSTEM_TOOL_DEFINITIONS.filter((candidate) => !callable.has(candidate.id))) {
    assert.equal(PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS.has(tool.id), false, tool.id)
  }
  for (const grant of CAPABILITY_GRANT_DEFINITIONS) {
    assert.equal(PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS.has(grant.id), false, grant.id)
    assert.equal(
      agentHoldsExplicitBuiltin({ agentKind: 'personal_assistant', toolPolicy: null }, grant.id),
      false,
      grant.id,
    )
  }
})

test('an explicit-grant builtin: held by the Personal Assistant, allowed per ordinary agent', () => {
  const explicit = BUILTIN_TOOL_DEFINITIONS.filter(
    (tool) => tool.requiresExplicitGrant && isPersonalAssistantToolEligible(tool),
  )
  assert.ok(explicit.length > 0)
  for (const tool of explicit) {
    // No allow needed, and a stored `false` takes nothing away.
    assert.equal(agentHoldsExplicitBuiltin({ agentKind: 'personal_assistant', toolPolicy: null }, tool.id), true)
    assert.equal(
      agentHoldsExplicitBuiltin({ agentKind: 'personal_assistant', toolPolicy: { [tool.id]: false } }, tool.id),
      true,
    )
    assert.equal(agentHoldsExplicitBuiltin({ agentKind: 'shared', toolPolicy: null }, tool.id), false)
    // The allow is read from the key that grants the tool: every browser verb's
    // is the one browser grant.
    const key = explicitGrantKey(tool.id)
    assert.equal(agentHoldsExplicitBuiltin({ agentKind: 'shared', toolPolicy: { [key]: true } }, tool.id), true)
    if (key !== tool.id) {
      assert.equal(agentHoldsExplicitBuiltin({ agentKind: 'shared', toolPolicy: { [tool.id]: true } }, tool.id), false)
    }
  }
  // An ordinary agent's own verb stays behind its per-agent allow, for anyone.
  assert.equal(
    agentHoldsExplicitBuiltin({ agentKind: 'personal_assistant', toolPolicy: null }, 'agent_peer_delegate'),
    false,
  )
})

test('the to-dos category is exactly the tools an agent’s todosEnabled switch withholds', () => {
  // The admin reads the category to show them off for an agent whose switch
  // is off (the Personal Assistant's is); the worker withholds these ids.
  assert.deepEqual(
    BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.category === 'todos').map((tool) => tool.id).sort(),
    TODO_TOOL_DEFINITIONS.map((tool) => tool.id).sort(),
  )
})
