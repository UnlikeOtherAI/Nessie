import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildToolPolicy,
  isAgentToolAccessBuiltin,
  isDesignerCatalogBuiltin,
  isToolEnabled,
  personalAssistantToolOptions,
  type DesignerToolOption,
} from '../src/facades/designer/tool-catalog.js'

const tool = (overrides: Record<string, unknown> = {}) => ({
  builtin: true,
  enabled: true,
  id: 'ordinary_tool',
  personalAssistantOnly: false,
  projectDelegatedOnly: false,
  requiresExplicitGrant: false,
  ...overrides,
})

test('agent tool access shows explicit grants but only project-eligible PA tools', () => {
  assert.equal(isAgentToolAccessBuiltin(tool({
    id: 'ticket_create',
    personalAssistantOnly: true,
    projectDelegatedOnly: true,
  })), true)
  assert.equal(isAgentToolAccessBuiltin(tool({
    id: 'agent_peer_delegate',
    requiresExplicitGrant: true,
  })), true)
  assert.equal(isAgentToolAccessBuiltin(tool({
    id: 'browser_open',
    requiresExplicitGrant: true,
  })), true)
  assert.equal(isAgentToolAccessBuiltin(tool({
    id: 'authored_message_search',
    personalAssistantOnly: true,
  })), false)
})

test('agent tool access still hides disabled builtins', () => {
  assert.equal(isAgentToolAccessBuiltin(tool({
    enabled: false,
    id: 'ticket_create',
    personalAssistantOnly: true,
    projectDelegatedOnly: true,
  })), false)
})

const grant = (key: string): DesignerToolOption => ({
    allowMode: true,
    defaultEnabled: false,
    description: key,
    group: 'Projects',
    key,
    kind: 'builtin',
    label: key,
  })

test('explicit and project-delegated grants serialize as default-off allows', () => {
  const grants = [grant('browser_open'), grant('agent_peer_delegate'), grant('ticket_create')]

  assert.deepEqual(buildToolPolicy(grants, {}), {})
  assert.deepEqual(
    buildToolPolicy(grants, { agent_peer_delegate: true, browser_open: true, ticket_create: true }),
    { agent_peer_delegate: true, browser_open: true, ticket_create: true },
  )
})


test('create and non-owner catalogues omit protected tools before policy serialization', () => {
  const browser = tool({ id: 'browser_open', requiresExplicitGrant: true })
  assert.equal(isDesignerCatalogBuiltin(browser, false), false)
  assert.equal(isDesignerCatalogBuiltin(browser, true), false)
  assert.equal(isDesignerCatalogBuiltin(browser, true, 'registry-browser'), true)
})

test('the Personal Assistant lists every tool it holds, each on', () => {
  const options = personalAssistantToolOptions([
    { ...tool({ id: 'web_search' }), category: 'web', description: 'd', label: 'Web search' },
    // A Personal-Assistant-only tool a shared agent's list leaves out.
    { ...tool({ id: 'ticket_search', personalAssistantOnly: true }), category: 'projects', description: 'd', label: 'Search tickets' },
    // Explicit grants and lent project tools are on, not "grant me".
    { ...tool({ id: 'gmail_search', requiresExplicitGrant: true }), category: 'email-calendar', description: 'd', label: 'Gmail' },
    { ...tool({ id: 'ticket_create', personalAssistantOnly: true, projectDelegatedOnly: true }), category: 'projects', description: 'd', label: 'Create ticket' },
    // A tool added later, with no flags at all.
    { ...tool({ id: 'brand_new_tool' }), category: 'team', description: 'd', label: 'Brand new' },
    // Not the assistant's: a specialist's verb and an ordinary agent's own.
    { ...tool({ id: 'agent_create', identityDelegatedOnly: true, personalAssistantOnly: true }), category: 'agents', description: 'd', label: 'Create agent' },
    { ...tool({ id: 'agent_peer_delegate', requiresExplicitGrant: true, sharedAgentOnly: true }), category: 'agents', description: 'd', label: 'Ask peer' },
    // Switched off for the organisation.
    { ...tool({ enabled: false, id: 'disabled_tool' }), category: 'web', description: 'd', label: 'Disabled' },
    { ...tool({ id: 'todo_start' }), category: 'todos', description: 'd', label: 'Start to-do' },
  ], false)

  assert.deepEqual(
    options.map((option) => option.key).sort(),
    ['brand_new_tool', 'gmail_search', 'ticket_create', 'ticket_search', 'todo_start', 'web_search'],
  )
  for (const option of options) {
    assert.equal(option.allowMode, false, option.key)
    assert.equal(option.projectDelegatedOnly, undefined, option.key)
    assert.equal(option.defaultEnabled, option.key !== 'todo_start', option.key)
  }
  // Nothing in a policy can switch a row: the list renders with no state.
  assert.equal(options.every((option) => isToolEnabled(option, {}) === option.defaultEnabled), true)
  // To-dos read on only when the agent's own switch is on.
  assert.equal(
    personalAssistantToolOptions([{ ...tool({ id: 'todo_start' }), category: 'todos', description: 'd', label: 'Start to-do' }], true)[0]?.defaultEnabled,
    true,
  )
})
