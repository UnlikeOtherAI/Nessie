import assert from 'node:assert/strict'
import { before } from 'node:test'

import * as React from 'react'
import type { KnowledgeRoot } from '@nessie/schemas'

import i18n from '../../src/i18n/i18n.js'
import {
  buildDocumentsTreeModel,
  type DocumentsTreeInput,
} from '../../src/components/features/knowledge/finder/buildDocumentsTreeModel'
import {
  isSidebarBranch,
  type SidebarMenuChildren,
  type SidebarMenuItem,
  type SidebarMenuModel,
  type SidebarMenuRow,
} from '../../src/components/shared/sidebar-menu/model'
import type { KnowledgePageRecord } from '../../src/facades/knowledge/hooks'
import { initializeTestLocalization } from './localization-assertions.js'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

// What the Documents tree holds is a function of what the Finder knows, so it
// is asserted here as data, without drawing it.

before(async () => {
  await initializeTestLocalization()
})

const space = (spaceId: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ name, spaceId, ...extra })

export const ROOT = {
  agentHomes: [space('home-cto', 'CTO documents', { ownerAgentId: 'cto' }), space('orphan', 'Nobody’s')],
  agentHomesTruncated: false,
  myDocuments: space('mine', 'My Documents'),
  projects: [{ space: space('delivery', 'Delivery documents', { projectName: 'Delivery' }) }],
  shared: [space('handbook', 'Handbook')],
  sharedWithMeCount: 2,
} as unknown as KnowledgeRoot

export const page = (id: string, kind: KnowledgePageRecord['kind'], parentPageId: string | null = null, extra = {}) =>
  ({ id, kind, parentPageId, status: 'published', title: id, ...extra }) as unknown as KnowledgePageRecord

export const PAGES = [
  page('contracts', 'folder'),
  page('2026', 'folder', 'contracts'),
  page('rates', 'spreadsheet', '2026', { status: 'draft' }),
  page('supplier.pdf', 'file', '2026'),
  page('diagram.png', 'file'),
  page('notes', 'document', null, { status: 'draft', sharedByLink: true }),
  page('empty', 'folder'),
]

export type Calls = Array<[string, ...unknown[]]>

export const build = (overrides: Partial<DocumentsTreeInput> = {}, calls: Calls = []): SidebarMenuModel => {
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]) }
  return buildDocumentsTreeModel({
    activeRootRowId: 'mine',
    browseTo: record('browse'),
    createFolderColumnKey: null,
    createFolderPending: false,
    expandedPageIds: new Set(['contracts', '2026']),
    onCancelFolder: record('cancelFolder'),
    onCloseSpace: record('closeSpace'),
    onOpenAgent: record('openAgent'),
    onOpenDocument: record('openDocument'),
    onOpenRoot: record('openRoot'),
    onReopenSpace: record('reopenSpace'),
    onRetryPages: record('retryPages'),
    onRetryRoot: record('retryRoot'),
    onSubmitFolder: record('submitFolder'),
    onTogglePage: record('togglePage'),
    openSpaceId: 'mine',
    pagePath: [],
    pagesState: 'ready',
    picture: 20,
    retryLabel: 'Retry',
    root: ROOT,
    rootState: 'ready',
    rowsIn: (parentPageId) => PAGES.filter((held) => held.parentPageId === parentPageId),
    selectedSpaceId: 'mine',
    sharedByLinkLabel: 'Shared by link',
    t: i18n.getFixedT('en-GB', 'knowledgeFinder'),
    tables: false,
    token: null,
    ...overrides,
  })
}

export const listed = (held: SidebarMenuChildren | SidebarMenuRow['children']): SidebarMenuItem[] => {
  assert.ok(held && !isSidebarBranch(held) && held.status === 'ready', 'the list is there to read')
  return held.items
}
export const rowsOf = (items: SidebarMenuItem[]): SidebarMenuRow[] =>
  items.filter((item): item is SidebarMenuRow => item.kind === 'row')
export const group = (model: SidebarMenuModel, id: string): SidebarMenuRow[] => {
  const found = model.groups.find((candidate) => candidate.id === id)
  assert.ok(found, `the tree has no ${id} group`)
  return rowsOf(listed(found.items))
}
export const named = (rows: SidebarMenuRow[], id: string): SidebarMenuRow => {
  const found = rows.find((candidate) => candidate.id === id)
  assert.ok(found, `no row ${id}`)
  return found
}
type Press = { ctrlKey: boolean; detail: number; metaKey: boolean; shiftKey: boolean }
export const press = (row: SidebarMenuRow, event: Partial<Press> = {}) =>
  row.onSelect?.({ ctrlKey: false, detail: 1, metaKey: false, shiftKey: false, ...event } as never)
