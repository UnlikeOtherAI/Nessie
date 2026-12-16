import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'

import { loadAgentToolCatalog } from '../src/agent-tool-catalog.js'
import { buildGlobalAgentCatalogueBlock } from '../src/global-agent-catalogue.js'

const cataloguePrisma = {
  toolRegistryEntry: {
    findMany: async () => [],
  },
}

test('the Designer catalogue keeps project-delegated PA tools visible to the owner', async () => {
  const catalogue = await loadAgentToolCatalog(cataloguePrisma as never, {
    organizationId: 'org-1',
  })

  for (const key of ['ticket_create', 'ticket_search', 'ticket_document_link_add']) {
    assert.ok(catalogue.togglable.some(entry => entry.key === key), key)
  }
  assert.ok(catalogue.restricted.some(entry => entry.key === 'ticket_search_remote'))
  assert.ok(catalogue.restricted.some((entry) => entry.key === 'ticket_board_create'))
  assert.ok(catalogue.restricted.some((entry) => entry.key === 'authored_message_search'))
})

// Run setup lends a project board tool only when the policy says `true`, so a
// catalogue that called them "on by default" had the Designer promise an agent
// the board and then build it without a single ticket tool.
test('every project board tool is off until the policy grants it, and says where it works', async () => {
  const catalogue = await loadAgentToolCatalog(cataloguePrisma as never, {
    organizationId: 'org-1',
  })
  const entries = new Map(
    [...catalogue.togglable, ...catalogue.restricted].map((entry) => [entry.key, entry]),
  )
  const projectTools = BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.projectDelegatedOnly)
  assert.ok(projectTools.length > 0)
  for (const tool of projectTools) {
    const entry = entries.get(tool.id)
    assert.ok(entry, `${tool.id} is in the catalogue`)
    assert.equal(entry.allowMode, true, `${tool.id} is allow-mode`)
    assert.equal(entry.defaultEnabled, false, `${tool.id} is off by default`)
    assert.equal(entry.projectChannelOnly, true, `${tool.id} is marked project-channel only`)
  }
  // Ordinary builtins keep their deny-mode default and carry no marker.
  const webSearch = entries.get('web_search')
  assert.equal(webSearch?.allowMode, false)
  assert.equal(webSearch?.defaultEnabled, true)
  assert.equal(webSearch?.projectChannelOnly, undefined)

  const rendered = buildGlobalAgentCatalogueBlock({
    catalogue,
    executors: [],
    models: null,
    tiers: null,
    writeSurface: 'agent_tools',
  })
  const ticketCreate = rendered.split('\n').find((line) => line.startsWith('- ticket_create ('))
  assert.ok(ticketCreate)
  assert.match(ticketCreate, /off by default; set true; works only in the project channels it is bound to/)
  assert.doesNotMatch(ticketCreate, /on by default/)
  assert.match(rendered, /project board tools are OFF unless policy says true/i)
})

test('the Designer names every registry tool, with why an agent cannot simply have it', async () => {
  const rows = [
    { description: 'Run a command.', enabled: true, handlerKind: 'executor', id: 'exec-1', label: 'Run command', metadata: {}, source: 'executor', status: 'active', toolId: 'executor.run' },
    { description: 'Pending.', enabled: true, handlerKind: 'mcp', id: 'mcp-pending', label: 'Pending tool', metadata: {}, source: 'mcp_remote', status: 'pending_review', toolId: 'app:pending' },
    { description: 'Live.', enabled: true, handlerKind: 'mcp', id: 'mcp-live', label: 'Live tool', metadata: {}, source: 'mcp_remote', status: 'active', toolId: 'app:live' },
    { description: 'Personal explicit.', enabled: true, handlerKind: 'mcp', id: 'mcp-personal',
      label: 'Personal tool', metadata: { requiresExplicitGrant: true }, source: 'mcp_remote',
      scopeKey: 'mcp:org-1:user:person-1', status: 'active', toolId: 'app:personal' },
  ]
  const catalogue = await loadAgentToolCatalog({
    toolRegistryEntry: {
      findMany: async (query: { where: { builtin?: boolean } }) => (query.where.builtin === true
        ? [{ enabled: false, toolId: 'web_search' }]
        : rows),
    },
  } as never, { organizationId: 'org-1' })
  const restricted = new Map(catalogue.restricted.map((entry) => [entry.key, entry.restriction]))

  assert.equal(restricted.get('web_search'), 'turned_off')
  assert.equal(restricted.get('exec-1'), 'machine_operation')
  assert.equal(restricted.get('mcp-pending'), 'app_tool_inactive')
  assert.ok(catalogue.togglable.some((entry) => entry.key === 'mcp-live'))
  const live = catalogue.togglable.find((entry) => entry.key === 'mcp-live')
  assert.equal(live?.defaultEnabled, true)
  assert.equal(live?.allowMode, false)
  const personal = catalogue.togglable.find((entry) => entry.key === 'mcp-personal')
  assert.equal(personal?.defaultEnabled, true)
  assert.equal(personal?.allowMode, false)
  // Only the live app tool counts as an active connected-app tool.
  assert.equal(catalogue.connectorCount, 2)
  // Every builtin is named somewhere, switched off or not.
  const named = new Set([...catalogue.togglable, ...catalogue.restricted].map((entry) => entry.key))
  for (const tool of BUILTIN_TOOL_DEFINITIONS) assert.ok(named.has(tool.id), tool.id)
})
