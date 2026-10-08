import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'
import { initializeLocalization } from '../src/i18n/i18n.js'
import type { McpToolRegistryRecord } from '../src/facades/tool-grants/hooks'

await initializeLocalization()

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/admin',
})
const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
;(globalThis as typeof globalThis & { React: typeof React }).React = React
Object.assign(globalThis, {
  document: dom.window.document,
  Element: dom.window.Element,
  Event: dom.window.Event,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  KeyboardEvent: dom.window.KeyboardEvent,
  MouseEvent: dom.window.MouseEvent,
  Node: dom.window.Node,
  window: dom.window,
})

const tool: McpToolRegistryRecord = {
  bundleId: null,
  createdAt: new Date(0).toISOString(),
  createdBy: 'test',
  description: 'A tool for testing table interactions.',
  enabled: true,
  grants: [],
  heldByPersonalAssistant: false,
  id: 'tool-1',
  inputSchema: {},
  label: 'Reviewable tool',
  managedProductSlug: null,
  mcpInstanceId: null,
  organizationId: null,
  outputSchema: null,
  policyKey: 'tool.test',
  requiresExplicitGrant: false,
  scopeKey: 'org:test',
  source: 'builtin',
  status: 'active',
  tags: [],
  toolId: 'test.tool',
  transport: 'direct',
  transportConfig: {},
  updatedAt: new Date(0).toISOString(),
  version: '1',
}

test('tool selection stays separate from row opening; the row remains keyboard-openable', async () => {
  const { ToolsTable } = await import('../src/components/features/workflow-tools/ToolsTable.js')
  const opened: string[] = []
  const selected: string[] = []
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)

  try {
    await act(async () => {
      root.render(h(ToolsTable, {
        emptyMessage: 'No tools',
        isLoading: false,
        isReviewable: () => true,
        onOpen: (id: string) => opened.push(id),
        onToggleSelected: (id: string) => selected.push(id),
        selectedForReview: new Set<string>(),
        tools: [tool],
      }))
    })

    const row = container.querySelector('tbody tr[tabindex="0"]')
    const checkbox = container.querySelector('input[type="checkbox"]')
    assert.ok(row)
    assert.ok(checkbox)
    await act(async () => { (checkbox as HTMLInputElement).click() })
    assert.deepEqual(selected, ['tool-1'])
    assert.deepEqual(opened, [])

    await act(async () => {
      row.dispatchEvent(new dom.window.KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }))
    })
    assert.deepEqual(opened, ['tool-1'])
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})

test('paired-agent revoke cannot also open its row and respects its pending state', async () => {
  const { PairedAgentsTable } = await import('../src/components/features/paired-agents/PairedAgentsTable.js')
  const opened: string[] = []
  const revoked: string[] = []
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const credential = {
    createdAt: new Date(0).toISOString(),
    expiresAt: '2099-01-01T00:00:00.000Z',
    id: 'credential-1',
    label: 'Nessie CLI',
    lastUsedAt: null,
    revokedAt: null,
    scopes: [],
  }

  try {
    await act(async () => {
      root.render(h(PairedAgentsTable, {
        credentials: [credential],
        emptyMessage: 'No agents',
        isLoading: false,
        onOpen: (id: string) => opened.push(id),
        onRevoke: (id: string) => revoked.push(id),
        revokePending: false,
        showOwner: false,
      }))
    })

    const row = container.querySelector('tbody tr[tabindex="0"]')
    const revoke = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Revoke'))
    assert.ok(row)
    assert.ok(revoke)
    await act(async () => { revoke.click() })
    assert.deepEqual(revoked, ['credential-1'])
    assert.deepEqual(opened, [])

    await act(async () => {
      root.render(h(PairedAgentsTable, {
        credentials: [credential],
        emptyMessage: 'No agents',
        isLoading: false,
        onOpen: (id: string) => opened.push(id),
        onRevoke: (id: string) => revoked.push(id),
        revokePending: true,
        showOwner: false,
      }))
    })
    const disabledRevoke = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Revoke'))
    assert.ok(disabledRevoke?.disabled)
    await act(async () => {
      row.dispatchEvent(new dom.window.KeyboardEvent('keydown', { bubbles: true, key: ' ' }))
    })
    assert.deepEqual(opened, ['credential-1'])
    assert.deepEqual(revoked, ['credential-1'])
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})
