import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'

import {
  SUPERVISED_MEMBER_WITHHELD_CATEGORIES,
  SUPERVISED_MEMBER_WITHHELD_TOOL_IDS,
  supervisedMemberMcpToolset,
} from './supervised-run-confinement.js'

/**
 * What an agent working for a supervised member holds
 * (docs/standards/member-supervision.md): decided by each tool's declared
 * category and its agent-design flag, never by a list of names.
 */

test('the withheld set is exactly the categories and the agent-design tools, by declaration', () => {
  for (const tool of BUILTIN_TOOL_DEFINITIONS) {
    const expected = SUPERVISED_MEMBER_WITHHELD_CATEGORIES.has(tool.category) || tool.identityDelegatedOnly === true
    assert.equal(SUPERVISED_MEMBER_WITHHELD_TOOL_IDS.has(tool.id), expected, tool.id)
  }
})

test('email, calls, Clients outreach and the browser are withheld; talking to a helper is not', () => {
  for (const category of ['email-calendar', 'agent-mailbox', 'calls', 'clients', 'social', 'newsletter', 'browser', 'apps']) {
    const tools = BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.category === category)
    assert.ok(tools.length > 0, `${category} has tools to withhold`)
    for (const tool of tools) assert.ok(SUPERVISED_MEMBER_WITHHELD_TOOL_IDS.has(tool.id), tool.id)
  }
  // A child's assistant hands homework to the tutor; it must still be able to.
  for (const id of ['agent_handoff', 'agent_conversation_start', 'kb_page_read']) {
    if (BUILTIN_TOOL_DEFINITIONS.some((tool) => tool.id === id)) {
      assert.equal(SUPERVISED_MEMBER_WITHHELD_TOOL_IDS.has(id), false, id)
    }
  }
  assert.ok(SUPERVISED_MEMBER_WITHHELD_TOOL_IDS.has('agent_create'))
})

test('a supervised member run is offered no connector tool, and a named one is refused', async () => {
  const toolset = supervisedMemberMcpToolset()
  assert.deepEqual(toolset.entries, [])
  const result = await toolset.dispatch('gmail__send', { to: 'someone@example.test' })
  assert.equal(result.success, false)
})
