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
 * category, its calendar-reading declaration and its agent-design flag, never
 * by a list of names (docs/standards/member-agent-rules.md → "Calendar reading").
 */

test('the withheld set is exactly the categories and the agent-design tools, by declaration', () => {
  for (const tool of BUILTIN_TOOL_DEFINITIONS) {
    const expected = (SUPERVISED_MEMBER_WITHHELD_CATEGORIES.has(tool.category) && tool.calendarRead !== true)
      || tool.identityDelegatedOnly === true
      || tool.personalConnectorDiscovery === true
      || tool.agentManagement === true
    assert.equal(SUPERVISED_MEMBER_WITHHELD_TOOL_IDS.has(tool.id), expected, tool.id)
  }
})

test('email, calls, Clients outreach and the browser are withheld; talking to a helper is not', () => {
  for (const category of ['email-calendar', 'agent-mailbox', 'calls', 'clients', 'social', 'newsletter', 'browser', 'apps']) {
    const tools = BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.category === category)
    assert.ok(tools.length > 0, `${category} has tools to withhold`)
    for (const tool of tools.filter((entry) => entry.calendarRead !== true)) {
      assert.ok(SUPERVISED_MEMBER_WITHHELD_TOOL_IDS.has(tool.id), tool.id)
    }
  }
  // A child's assistant hands homework to the tutor; it must still be able to.
  for (const id of ['agent_handoff', 'agent_conversation_start', 'kb_page_read']) {
    if (BUILTIN_TOOL_DEFINITIONS.some((tool) => tool.id === id)) {
      assert.equal(SUPERVISED_MEMBER_WITHHELD_TOOL_IDS.has(id), false, id)
    }
  }
  assert.ok(SUPERVISED_MEMBER_WITHHELD_TOOL_IDS.has('agent_create'))
  assert.ok(SUPERVISED_MEMBER_WITHHELD_TOOL_IDS.has('agent_specialist_hire'))
})

test('calendar reading is kept and every other email or calendar tool is withheld', () => {
  const emailCalendar = BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.category === 'email-calendar')
  const reads = emailCalendar.filter((tool) => tool.calendarRead === true).map((tool) => tool.id)
  assert.ok(reads.includes('calendar_events_list') && reads.includes('calendar_list'), reads.join(','))
  for (const id of reads) assert.equal(SUPERVISED_MEMBER_WITHHELD_TOOL_IDS.has(id), false, id)
  for (const id of ['gmail_search', 'gmail_draft_send', 'calendar_event_create', 'calendar_freebusy']) {
    assert.ok(SUPERVISED_MEMBER_WITHHELD_TOOL_IDS.has(id), id)
  }
  // A tool that reads a calendar says only that: it never sends, books or changes.
  for (const tool of emailCalendar.filter((entry) => entry.calendarRead === true)) {
    assert.equal(tool.safe, true, tool.id)
  }
})

test('a supervised member run is offered no connector tool, and a named one is refused', async () => {
  const toolset = supervisedMemberMcpToolset()
  assert.deepEqual(toolset.entries, [])
  const result = await toolset.dispatch('gmail__send', { to: 'someone@example.test' })
  assert.equal(result.success, false)
})
