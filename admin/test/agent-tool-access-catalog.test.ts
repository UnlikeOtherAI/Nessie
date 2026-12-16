import assert from 'node:assert/strict'
import test from 'node:test'
import { mcpToolPolicyDefault } from '@nessie/schemas'

import {
  buildToolPolicy,
  designerConnectorOptions,
  isAgentToolAccessBuiltin,
  isDesignerCatalogBuiltin,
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
  const grants = ['browser_open', 'agent_peer_delegate', 'ticket_create', 'ticket_search', 'ticket_document_link_add'].map(grant)

  assert.deepEqual(buildToolPolicy(grants, {}), {})
  assert.deepEqual(
    buildToolPolicy(grants, { agent_peer_delegate: true, browser_open: true, ticket_create: true,
      ticket_search: true, ticket_document_link_add: true }),
    { agent_peer_delegate: true, browser_open: true, ticket_create: true,
      ticket_search: true, ticket_document_link_add: true },
  )
})

test('ordinary connector defaults on and an explicit denial serializes as false', () => {
  const defaults = mcpToolPolicyDefault({ requiresExplicitGrant: false })
  assert.deepEqual(defaults, { allowMode: false, defaultEnabled: true })
  const connector: DesignerToolOption = {
    ...defaults, description: 'Read connected app', group: 'Connected apps',
    key: 'registry-row', kind: 'mcp', label: 'Connected app',
  }
  assert.deepEqual(buildToolPolicy([connector], {}), {})
  assert.deepEqual(buildToolPolicy([connector], { 'registry-row': false }),
    { 'registry-row': false })
})

test('a user install is default-on even with explicit-grant metadata', () => {
  assert.deepEqual(mcpToolPolicyDefault({ requiresExplicitGrant: true },
    'mcp:org-1:user:person-1'), { allowMode: false, defaultEnabled: true })
  assert.deepEqual(mcpToolPolicyDefault({ requiresExplicitGrant: true },
    'mcp:org-1:team:team-1'), { allowMode: true, defaultEnabled: false })
  const options = designerConnectorOptions([{ id: 'personal-row', label: 'Personal',
    description: 'Search', builtin: false, enabled: true, status: 'active',
    requiresExplicitGrant: true, scopeKey: 'mcp:org-1:user:person-1' },
  { id: 'shared-row', label: 'Shared', description: 'Search', builtin: false,
    enabled: true, status: 'active', requiresExplicitGrant: true,
    scopeKey: 'mcp:org-1:team:team-1' }] as never)
  assert.deepEqual(options.map((item) => item.key), ['personal-row'])
  assert.deepEqual(buildToolPolicy(options, { 'personal-row': false }),
    { 'personal-row': false })
})


test('create and non-owner catalogues omit protected tools before policy serialization', () => {
  const browser = tool({ id: 'browser_open', requiresExplicitGrant: true })
  assert.equal(isDesignerCatalogBuiltin(browser, false), false)
  assert.equal(isDesignerCatalogBuiltin(browser, true), false)
  assert.equal(isDesignerCatalogBuiltin(browser, true, 'registry-browser'), true)
})

test('the Personal Assistant lists every tool the API says it holds, each on', () => {
  // `heldByPersonalAssistant` is the runtime's own set, resolved by the API
  // (`PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS`); the list never re-derives it.
  const held = (id: string, overrides: Record<string, unknown> = {}) =>
    ({ ...tool({ id, ...overrides }), heldByPersonalAssistant: true })
  const options = personalAssistantToolOptions([
    { ...held('web_search'), category: 'web', description: 'd', label: 'Web search' },
    // A Personal-Assistant-only tool a shared agent's list leaves out.
    { ...held('ticket_search_remote', { personalAssistantOnly: true }), category: 'projects', description: 'd', label: 'Search provider tickets' },
    // Explicit grants and lent project tools are on, not "grant me".
    { ...held('gmail_search', { requiresExplicitGrant: true }), category: 'email-calendar', description: 'd', label: 'Gmail' },
    { ...held('ticket_create', { personalAssistantOnly: true, projectDelegatedOnly: true }), category: 'projects', description: 'd', label: 'Create ticket' },
    // Not the assistant's: a specialist's verb, an ordinary agent's own verb,
    // a capability grant and a workflow-only step are rows it does not hold.
    { ...tool({ id: 'agent_create', personalAssistantOnly: true }), category: 'agents', description: 'd', label: 'Create agent' },
    { ...tool({ id: 'agent_peer_delegate', requiresExplicitGrant: true }), category: 'agents', description: 'd', label: 'Ask peer' },
    { ...tool({ id: 'project_operator', requiresExplicitGrant: true }), category: 'projects', description: 'd', label: 'Project operator' },
    { ...tool({ id: 'state_get' }), category: 'workflows', description: 'd', label: 'State get' },
    // Switched off for the organisation.
    { ...held('disabled_tool', { enabled: false }), category: 'web', description: 'd', label: 'Disabled' },
    { ...held('todo_start'), category: 'todos', description: 'd', label: 'Start to-do' },
  ], false)

  assert.deepEqual(
    options.map((option) => option.key).sort(),
    ['gmail_search', 'ticket_create', 'ticket_search_remote', 'todo_start', 'web_search'],
  )
  for (const option of options) {
    assert.equal(option.allowMode, false, option.key)
    assert.equal(option.projectDelegatedOnly, undefined, option.key)
    assert.equal(option.defaultEnabled, option.key !== 'todo_start', option.key)
  }
  // To-dos read on only when the agent's own switch is on.
  assert.equal(
    personalAssistantToolOptions([{ ...held('todo_start'), category: 'todos', description: 'd', label: 'Start to-do' }], true)[0]?.defaultEnabled,
    true,
  )
})

test('Checklist access is visible beside the ticket read/write grants it inherits', async () => {
  const { isToolEnabled } = await import('../src/facades/designer/tool-catalog.js')
  const read = { key: 'ticket_checklist_read', defaultEnabled: false } as DesignerToolOption
  const write = { key: 'ticket_checklist_step_update', defaultEnabled: false } as DesignerToolOption
  assert.equal(isToolEnabled(read, { ticket_read: true }), true)
  assert.equal(isToolEnabled(write, { ticket_read: true }), false)
  assert.equal(isToolEnabled(write, { ticket_update: true }), true)
  assert.equal(isToolEnabled(read, { ticket_checklist_read: true }), true)
  assert.equal(isToolEnabled(write, {}), false)
})


test('Checklist inherited from ticket grants has no separate draft switch', async () => {
  const { isIncludedWithTicketAccess } = await import('../src/facades/designer/tool-catalog.js')
  const checklist = { kind: 'builtin', key: 'ticket_checklist_apply', defaultEnabled: false } as DesignerToolOption
  assert.equal(isIncludedWithTicketAccess(checklist, { ticket_update: true }), true)
  assert.equal(isIncludedWithTicketAccess(checklist, { ticket_update: true, ticket_checklist_apply: true }), true)
  assert.equal(isIncludedWithTicketAccess(checklist, { ticket_checklist_apply: true }), false)
  assert.equal(isIncludedWithTicketAccess(checklist, { ticket_read: true }), false)
  assert.equal(isIncludedWithTicketAccess({ ...checklist, key: 'todo_start' }, { todo_start: true }), false)
})
