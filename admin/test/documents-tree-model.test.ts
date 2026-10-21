import assert from 'node:assert/strict'
import test, { before } from 'node:test'

import * as React from 'react'
import { isValidElement } from 'react'
import type { KnowledgeRoot } from '@nessie/schemas'

import i18n from '../src/i18n/i18n.js'
import {
  buildDocumentsTreeModel,
  buildProjectDocumentsChildren,
  type DocumentsTreeInput,
  type ProjectDocumentsInput,
} from '../src/components/features/knowledge/finder/buildDocumentsTreeModel'
import {
  isSidebarBranch,
  type SidebarMenuChildren,
  type SidebarMenuItem,
  type SidebarMenuModel,
  type SidebarMenuRow,
} from '../src/components/shared/sidebar-menu/model'
import type { KnowledgePageRecord } from '../src/facades/knowledge/hooks'
import { initializeTestLocalization } from './support/localization-assertions.js'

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

const ROOT = {
  agentHomes: [space('home-cto', 'CTO documents', { ownerAgentId: 'cto' }), space('orphan', 'Nobody’s')],
  agentHomesTruncated: false,
  myDocuments: space('mine', 'My Documents'),
  projects: [{ space: space('delivery', 'Delivery documents', { projectName: 'Delivery' }) }],
  shared: [space('handbook', 'Handbook')],
  sharedWithMeCount: 2,
} as unknown as KnowledgeRoot

const page = (id: string, kind: KnowledgePageRecord['kind'], parentPageId: string | null = null, extra = {}) =>
  ({ id, kind, parentPageId, status: 'published', title: id, ...extra }) as unknown as KnowledgePageRecord

const PAGES = [
  page('contracts', 'folder'),
  page('2026', 'folder', 'contracts'),
  page('rates', 'spreadsheet', '2026', { status: 'draft' }),
  page('supplier.pdf', 'file', '2026'),
  page('diagram.png', 'file'),
  page('notes', 'document', null, { status: 'draft' }),
  page('empty', 'folder'),
]

test('an agent tree uses only its loaded private space, without waiting for the disabled org root', () => {
  const calls: Calls = []
  const overrides: Partial<DocumentsTreeInput> = {
    root: undefined, rootState: 'loading', scopedSpaceId: 'home-cto',
    rowsIn: () => [page('runbook', 'document', null, { spaceId: 'home-cto' }),
      page('other-private-agent-secret', 'document', null, { spaceId: 'other-agent' })],
  }
  const model = build(overrides, calls)
  assert.deepEqual(rowsOf(listed(model.groups[0]!.items)).map((row) => row.label), ['runbook'])
  const empty = build({ ...overrides, rowsIn: () => [] })
  assert.equal(empty.groups[0]!.items.status, 'ready', 'verified empty is never loading')
  assert.equal(build({ ...overrides, pagesState: 'loading' }).groups[0]!.items.status, 'loading')
  const failed = build({ ...overrides, pagesState: 'failed' }, calls).groups[0]!.items
  assert.equal(failed.status, 'error')
  if (failed.status === 'error') failed.onRetry()
  assert.deepEqual(calls, [['retryPages']])
})

type Calls = Array<[string, ...unknown[]]>

const build = (overrides: Partial<DocumentsTreeInput> = {}, calls: Calls = []): SidebarMenuModel => {
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]) }
  return buildDocumentsTreeModel({
    activeRootRowId: 'mine',
    browseTo: record('browse'),
    createFolderColumnKey: null,
    createFolderPending: false,
    desktop: false,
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
    t: i18n.getFixedT('en-GB', 'knowledgeFinder'),
    token: null,
    ...overrides,
  })
}

const listed = (held: SidebarMenuChildren | SidebarMenuRow['children']): SidebarMenuItem[] => {
  assert.ok(held && !isSidebarBranch(held) && held.status === 'ready', 'the list is there to read')
  return held.items
}
const rowsOf = (items: SidebarMenuItem[]): SidebarMenuRow[] =>
  items.filter((item): item is SidebarMenuRow => item.kind === 'row')
const group = (model: SidebarMenuModel, id: string): SidebarMenuRow[] => {
  const found = model.groups.find((candidate) => candidate.id === id)
  assert.ok(found, `the tree has no ${id} group`)
  return rowsOf(listed(found.items))
}
const named = (rows: SidebarMenuRow[], id: string): SidebarMenuRow => {
  const found = rows.find((candidate) => candidate.id === id)
  assert.ok(found, `no row ${id}`)
  return found
}
type Press = { ctrlKey: boolean; detail: number; metaKey: boolean; shiftKey: boolean }
const press = (row: SidebarMenuRow, event: Partial<Press> = {}) =>
  row.onSelect?.({ ctrlKey: false, detail: 1, metaKey: false, shiftKey: false, ...event } as never)

test('the tree stands in the Finder’s pane and lists the roots in their four groups', () => {
  const model = build()

  assert.equal(model.id, 'documents')
  assert.equal(model.frame, 'pane')
  assert.deepEqual(model.groups.map((held) => [held.id, held.header?.label, held.domId]), [
    ['top', undefined, undefined],
    ['projects', 'Projects', 'finder-projects'],
    ['agents', undefined, undefined],
    ['spaces', 'Spaces', 'finder-spaces'],
  ])
  assert.deepEqual(group(model, 'top').map((row) => [row.label, row.leading]), [
    ['Latest', { icon: 'history' }],
    ['Shared with me', { icon: 'share' }],
    ['My Documents', { icon: 'home' }],
  ])
  assert.deepEqual(group(model, 'projects').map((row) => row.label), ['Delivery'])
  assert.deepEqual(group(model, 'agents').map((row) => [row.label, row.leading]), [['Agents', { icon: 'bot' }]])
  assert.deepEqual(group(model, 'spaces').map((row) => [row.label, row.leading]), [
    ['Handbook', { icon: 'layers' }],
  ])
  for (const held of model.groups.flatMap((entry) => rowsOf(listed(entry.items)))) {
    assert.equal(held.emphasis, 'strong', `${held.label} is a root`)
  }
})

test('the Spaces header offers a "+" that makes a space, with spaces listed and with none', () => {
  const calls: Calls = []
  const header = (model: SidebarMenuModel) => model.groups.find((held) => held.id === 'spaces')?.header

  for (const shared of [ROOT.shared, []]) {
    const model = build({
      onCreateSpace: () => { calls.push(['createSpace']) },
      root: { ...ROOT, shared } as unknown as KnowledgeRoot,
    })
    const action = header(model)?.action
    assert.deepEqual(
      action && { icon: action.icon, id: action.id, label: action.label },
      { icon: 'plus', id: 'new-space', label: 'New space…' },
      `${shared.length} spaces listed`,
    )
    action?.onPress()
  }
  assert.deepEqual(calls, [['createSpace'], ['createSpace']])

  // Where the reader cannot make one there is no "+", and no other header has one.
  const without = build()
  assert.equal(header(without)?.action, undefined)
  assert.deepEqual(
    build({ onCreateSpace: () => undefined }).groups.filter((held) => held.header?.action).map((held) => held.id),
    ['spaces'],
  )
})

test('a row is found by what the Finder’s suites have always found it by', () => {
  const model = build()
  const mine = named(group(model, 'top'), 'space:mine')

  assert.deepEqual(named(group(model, 'top'), 'virtual:latest').data, {
    'data-finder-kind': 'virtual',
    'data-finder-row': 'virtual:latest',
    'data-finder-tree-row': 'true',
    'data-finder-variant': 'root',
  })
  assert.equal(mine.data?.['data-finder-row'], 'mine')
  assert.equal(mine.data?.['data-finder-kind'], 'space')
  const [contracts] = rowsOf(listed(mine.children))
  assert.deepEqual(contracts?.data, {
    'data-finder-kind': 'folder',
    'data-finder-row': 'contracts',
    'data-finder-tree-row': 'true',
    'data-finder-variant': 'item',
  })
})

test('the open space holds its folders and documents; a closed folder holds nothing yet', () => {
  const mine = named(group(build(), 'top'), 'space:mine')
  const top = rowsOf(listed(mine.children))

  assert.deepEqual(top.map((row) => [row.label, row.leading, row.emphasis]), [
    ['contracts', { icon: 'folder' }, 'strong'],
    ['diagram.png', { icon: 'fileImage' }, undefined],
    ['notes', { icon: 'fileText' }, undefined],
    ['empty', { icon: 'folder' }, 'strong'],
  ])
  const contracts = named(top, 'page:contracts')
  assert.deepEqual(contracts.expansion, {
    id: 'page:contracts',
    labels: { collapse: 'Collapse contracts', expand: 'Expand contracts' },
    mode: 'toggle',
  })
  const year = named(rowsOf(listed(contracts.children)), 'page:2026')
  assert.deepEqual(rowsOf(listed(year.children)).map((row) => row.label), ['rates', 'supplier.pdf'])
  // A folder with nothing in it has nothing to open.
  assert.equal(named(top, 'page:empty').expansion, undefined)
  assert.equal(named(top, 'page:empty').children, undefined)
  // Rows under a folder that is closed are not built until it is opened.
  const closed = named(rowsOf(listed(named(group(build({ expandedPageIds: new Set() }), 'top'), 'space:mine')
    .children)), 'page:contracts')
  assert.equal(closed.expansion?.mode, 'toggle')
  assert.deepEqual(listed(closed.children), [])
})

test('a space is open only while it is the one selected, and closes by its chevron', () => {
  const calls: Calls = []
  const model = build({}, calls)
  const mine = named(group(model, 'top'), 'space:mine')
  const delivery = named(group(model, 'projects'), 'space:delivery')

  assert.equal(mine.expansion?.mode === 'controlled' && mine.expansion.expanded, true)
  assert.equal(delivery.expansion?.mode === 'controlled' && delivery.expansion.expanded, false)
  assert.deepEqual(listed(delivery.children), [])
  assert.deepEqual(
    mine.expansion?.mode === 'controlled' && mine.expansion.labels,
    { collapse: 'Collapse My Documents', expand: 'Expand My Documents' },
  )

  if (mine.expansion?.mode === 'controlled') mine.expansion.onToggle?.()
  if (delivery.expansion?.mode === 'controlled') delivery.expansion.onToggle?.()
  assert.deepEqual(calls.map(([name, first]) => [name, (first as { id?: string })?.id ?? first]), [
    ['closeSpace', 'mine'],
    ['reopenSpace', undefined],
    ['openRoot', 'delivery'],
  ])
  // Closed by hand, the selected space draws nothing under it.
  const closed = named(group(build({ openSpaceId: undefined }), 'top'), 'space:mine')
  assert.equal(closed.expansion?.mode === 'controlled' && closed.expansion.expanded, false)
  assert.deepEqual(listed(closed.children), [])
})

test('pressing a root opens it, and never closes it', () => {
  const calls: Calls = []
  const model = build({}, calls)

  press(named(group(model, 'top'), 'space:mine'))
  press(named(group(model, 'top'), 'virtual:latest'))
  assert.deepEqual(calls.map(([name, first]) => [name, (first as { id?: string })?.id]), [
    ['reopenSpace', undefined],
    ['openRoot', 'mine'],
    ['openRoot', 'virtual:latest'],
  ])
})

test('pressing a folder opens and closes it on the way to opening it', () => {
  const calls: Calls = []
  const model = build({ pagePath: ['contracts'] }, calls)
  const top = rowsOf(listed(named(group(model, 'top'), 'space:mine').children))

  // The folder on screen: the press only opens and closes.
  press(named(top, 'page:contracts'))
  assert.deepEqual(calls, [['togglePage', 'contracts']])
  calls.length = 0
  // Another folder: it opens, and the browser goes there.
  const year = named(rowsOf(listed(named(top, 'page:contracts').children)), 'page:2026')
  press(year)
  assert.deepEqual(calls, [['togglePage', '2026'], ['browse', ['contracts', '2026']]])
  calls.length = 0
  // A folder with nothing in it has nothing to toggle.
  press(named(top, 'page:empty'))
  assert.deepEqual(calls, [['browse', ['empty']]])
})

test('a document opens on the press that selects it, and on the second in the desktop shell', () => {
  const calls: Calls = []
  const document = (desktop: boolean) =>
    named(rowsOf(listed(named(group(build({ desktop }, calls), 'top'), 'space:mine').children)), 'page:notes')
  const opened = () => calls.filter(([name]) => name === 'openDocument').length

  press(document(false))
  assert.equal(opened(), 1)
  // The second click of a double-click must not open it again.
  press(document(false), { detail: 2 })
  assert.equal(opened(), 1)
  // A click that extends a selection opens nothing.
  press(document(false), { metaKey: true })
  press(document(false), { shiftKey: true })
  assert.equal(opened(), 1)

  press(document(true))
  assert.equal(opened(), 1, 'the first tap in the desktop shell opens nothing')
  press(document(true), { detail: 2 })
  assert.equal(opened(), 2)
  assert.deepEqual(calls.at(-1)?.[2], ['notes'])
})

test('the page on screen is current and its space the softer parent', () => {
  const at = (overrides: Partial<DocumentsTreeInput>) => {
    const model = build(overrides)
    const mine = named(group(model, 'top'), 'space:mine')
    const current: string[] = []
    const walk = (items: SidebarMenuItem[]) => {
      for (const row of rowsOf(items)) {
        if (row.selection === 'current') current.push(row.id)
        if (row.children && !isSidebarBranch(row.children) && row.children.status === 'ready') {
          walk(row.children.items)
        }
      }
    }
    for (const held of model.groups) walk(listed(held.items))
    return { current, mine: mine.selection }
  }

  assert.deepEqual(at({}), { current: ['space:mine'], mine: 'current' })
  assert.deepEqual(
    at({ activePageId: 'supplier.pdf', pagePath: ['contracts', '2026'] }),
    { current: ['page:supplier.pdf'], mine: 'ancestor' },
  )
  // A folder on screen is the last of the path.
  assert.deepEqual(at({ pagePath: ['contracts', '2026'] }), { current: ['page:2026'], mine: 'ancestor' })
  assert.deepEqual(
    at({ activeRootRowId: 'virtual:latest', openSpaceId: undefined, selectedSpaceId: undefined }),
    { current: ['virtual:latest'], mine: undefined },
  )
})

test('a draft says so; a published page and a file say nothing', () => {
  const mine = named(group(build(), 'top'), 'space:mine')
  const top = rowsOf(listed(mine.children))
  const year = rowsOf(listed(named(rowsOf(listed(named(top, 'page:contracts').children)), 'page:2026').children))

  assert.ok(isValidElement(named(top, 'page:notes').trailing))
  assert.ok(isValidElement(named(year, 'page:rates').trailing))
  assert.equal(named(top, 'page:diagram.png').trailing, undefined)
  assert.equal(named(top, 'page:contracts').trailing, undefined)
})

test('agents open on their own route, and an agent’s documents hang under its row', () => {
  const calls: Calls = []
  const closed = named(group(build({}, calls), 'agents'), 'virtual:agents')

  assert.equal(closed.expansion?.mode === 'controlled' && closed.expansion.expanded, false)
  if (closed.expansion?.mode === 'controlled') closed.expansion.onToggle?.()
  assert.deepEqual(calls.map(([name, first]) => [name, (first as { id: string }).id]), [
    ['openRoot', 'virtual:agents'],
  ])

  const open = named(group(build({
    activeRootRowId: 'virtual:agents', openSpaceId: 'home-cto', selectedSpaceId: 'home-cto',
  }, calls), 'agents'), 'virtual:agents')
  assert.equal(open.expansion?.mode === 'controlled' && open.expansion.expanded, true)
  assert.equal(open.selection, 'ancestor')
  const homes = rowsOf(listed(open.children))
  // A home nobody owns is not an agent's.
  assert.deepEqual(homes.map((row) => row.id), ['space:home-cto'])
  assert.equal(homes[0]?.selection, 'current')
  assert.equal(homes[0]?.data?.['data-finder-row'], 'home-cto')
  assert.ok(isValidElement(homes[0]?.leading))
  calls.length = 0
  if (homes[0]) press(homes[0])
  assert.deepEqual(calls.map(([name, first]) => [name, (first as { spaceId?: string })?.spaceId]), [
    ['reopenSpace', undefined],
    ['openAgent', 'home-cto'],
  ])
  // Standing on Agents itself, with no agent chosen, Agents is the row.
  assert.equal(
    named(group(build({ activeRootRowId: 'virtual:agents', openSpaceId: undefined, selectedSpaceId: undefined }),
      'agents'), 'virtual:agents').selection,
    'current',
  )
})

test('more agents than the tree lists says so under them', () => {
  const model = build({
    activeRootRowId: 'virtual:agents',
    root: { ...ROOT, agentHomesTruncated: true } as KnowledgeRoot,
  })
  const items = listed(named(group(model, 'agents'), 'virtual:agents').children)

  assert.deepEqual(items.at(-1), {
    id: 'limit', kind: 'note', text: 'Showing the first 200 accessible agents.', tone: 'quiet',
  })
})

test('a new folder is named in place, where it will be made', () => {
  const fieldIn = (items: SidebarMenuItem[]) => items.filter((item) => item.kind === 'field').length
  const inSpace = listed(named(group(build({ createFolderColumnKey: 'space:mine' }), 'top'), 'space:mine').children)
  const inFolder = build({ createFolderColumnKey: 'folder:contracts' })
  const contracts = named(rowsOf(listed(named(group(inFolder, 'top'), 'space:mine').children)), 'page:contracts')

  assert.equal(inSpace[0]?.kind, 'field')
  assert.equal(fieldIn(inSpace), 1)
  assert.equal(listed(contracts.children)[0]?.kind, 'field')
  assert.equal(fieldIn(listed(named(group(inFolder, 'top'), 'space:mine').children)), 0)

  // A folder with nothing in it yet still holds the field a new one is named in.
  const inEmpty = build({ createFolderColumnKey: 'folder:empty', expandedPageIds: new Set(['empty']) })
  const empty = named(rowsOf(listed(named(group(inEmpty, 'top'), 'space:mine').children)), 'page:empty')
  assert.equal(empty.expansion?.mode === 'toggle' && empty.expansion.id, 'page:empty')
  assert.deepEqual(listed(empty.children).map((item) => item.kind), ['field'])
})

test('the tree says when it is loading and when a read failed, and offers it again', () => {
  const calls: Calls = []
  const mine = (overrides: Partial<DocumentsTreeInput>) =>
    named(group(build(overrides, calls), 'top'), 'space:mine').children

  assert.deepEqual(mine({ pagesState: 'loading' }), { label: 'Loading documents…', status: 'loading' })
  const failed = mine({ pagesState: 'failed' })
  assert.ok(failed && !isSidebarBranch(failed) && failed.status === 'error')
  assert.deepEqual([failed.message, failed.retryLabel], ['Couldn’t load your documents.', 'Retry'])
  failed.onRetry()

  const loading = build({ root: undefined, rootState: 'loading' })
  assert.deepEqual(loading.groups.map((held) => held.items), [{ label: 'Loading documents…', status: 'loading' }])
  const [broken] = build({ root: undefined, rootState: 'failed' }, calls).groups
  assert.ok(broken && broken.items.status === 'error')
  assert.equal(broken.items.message, 'Couldn’t load your document spaces.')
  broken.items.onRetry()
  assert.deepEqual(calls, [['retryPages'], ['retryRoot']])
})

// ─── A project's documents, under its Docs row in the Projects menu ────────

const project = (overrides: Partial<ProjectDocumentsInput> = {}, calls: Calls = []): SidebarMenuChildren => {
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]) }
  return buildProjectDocumentsChildren({
    browseTo: record('browse'),
    createFolderColumnKey: null,
    createFolderPending: false,
    desktop: false,
    expandedPageIds: new Set(['contracts']),
    onCancelFolder: record('cancelFolder'),
    onCloseSpace: record('closeSpace'),
    onOpenDocument: record('openDocument'),
    onRetryPages: record('retryPages'),
    onRetrySpaces: record('retrySpaces'),
    onSelectSpace: record('selectSpace'),
    onSubmitFolder: record('submitFolder'),
    onTogglePage: record('togglePage'),
    openSpaceId: 'delivery',
    pagesState: 'ready',
    retryLabel: 'Retry',
    rowsIn: (parentPageId) => PAGES.filter((held) => held.parentPageId === parentPageId),
    selectedPageId: undefined,
    selectedSpaceId: 'delivery',
    spaces: [{ id: 'delivery', name: 'Delivery' }],
    spacesState: 'ready',
    t: i18n.getFixedT('en-GB', 'knowledgeFinder'),
    ...overrides,
  })
}

test('a project with one space holds that space’s folders and documents, the same rows as the tree', () => {
  const calls: Calls = []
  const top = rowsOf(listed(project({ selectedPageId: 'notes' }, calls)))

  assert.deepEqual(top.map((row) => [row.id, row.leading, row.selection]), [
    ['page:contracts', { icon: 'folder' }, undefined],
    ['page:diagram.png', { icon: 'fileImage' }, undefined],
    ['page:notes', { icon: 'fileText' }, 'current'],
    ['page:empty', { icon: 'folder' }, undefined],
  ])
  const contracts = named(top, 'page:contracts')
  assert.deepEqual(rowsOf(listed(contracts.children)).map((row) => row.label), ['2026'])
  assert.equal(contracts.expansion?.mode === 'toggle' && contracts.expansion.id, 'page:contracts')
  assert.equal(named(top, 'page:notes').data?.['data-finder-row'], 'notes')
  assert.ok(isValidElement(named(top, 'page:notes').trailing), 'a draft says so')

  press(named(top, 'page:diagram.png'))
  press(named(top, 'page:empty'))
  assert.deepEqual(calls, [
    ['openDocument', PAGES[4], ['diagram.png']],
    ['browse', ['empty']],
  ])
})

test('a project’s new folder is drawn where it will be made', () => {
  const [first] = listed(project({ createFolderColumnKey: 'space:delivery' }))
  assert.equal(first?.kind, 'field')
  const contracts = named(rowsOf(listed(project({ createFolderColumnKey: 'folder:contracts' }))), 'page:contracts')
  assert.equal(listed(contracts.children)[0]?.kind, 'field')
  const empty = named(rowsOf(listed(project({
    createFolderColumnKey: 'folder:empty',
    expandedPageIds: new Set(['empty']),
  }))), 'page:empty')
  assert.deepEqual(listed(empty.children).map((item) => item.kind), ['field'])
})

test('a project with several spaces lists them, the selected one open', () => {
  const calls: Calls = []
  const spaces = [{ id: 'delivery', name: 'Delivery' }, { id: 'research', name: 'Research notes' }]
  const held = rowsOf(listed(project({ spaces }, calls)))

  assert.deepEqual(held.map((row) => [row.id, row.label, row.leading, row.selection]), [
    ['space:delivery', 'Delivery', { icon: 'layers' }, 'current'],
    ['space:research', 'Research notes', { icon: 'layers' }, undefined],
  ])
  const [delivery, research] = held
  assert.ok(delivery && research)
  assert.equal(delivery.expansion?.mode === 'controlled' && delivery.expansion.expanded, true)
  assert.deepEqual(rowsOf(listed(delivery.children)).map((row) => row.label),
    ['contracts', 'diagram.png', 'notes', 'empty'])
  assert.deepEqual(listed(research.children), [])
  assert.equal(
    named(rowsOf(listed(project({ selectedPageId: 'notes', spaces }))), 'space:delivery').selection,
    'ancestor',
  )

  press(research)
  if (delivery.expansion?.mode === 'controlled') delivery.expansion.onToggle?.()
  if (research.expansion?.mode === 'controlled') research.expansion.onToggle?.()
  assert.deepEqual(calls, [['selectSpace', 'research'], ['closeSpace', 'delivery'], ['selectSpace', 'research']])
})

test('a project’s documents say when they load, fail, or there are none', () => {
  const calls: Calls = []
  const empty = { id: 'empty', kind: 'note', text: 'Nothing here yet.', tone: 'quiet' }

  assert.deepEqual(project({ pagesState: 'loading' }), { label: 'Loading documents…', status: 'loading' })
  // The space about to be selected is loading until it is.
  assert.deepEqual(project({ selectedSpaceId: undefined }), { label: 'Loading documents…', status: 'loading' })
  assert.deepEqual(project({ rowsIn: () => [] }), { items: [empty], status: 'ready' })
  assert.deepEqual(project({ spaces: [], spacesState: 'loading' }), { label: 'Loading documents…', status: 'loading' })
  assert.deepEqual(project({ spaces: [] }), { items: [empty], status: 'ready' })

  const failedPages = project({ pagesState: 'failed' }, calls)
  assert.ok(failedPages.status === 'error')
  assert.equal(failedPages.message, 'Couldn’t load your documents.')
  failedPages.onRetry()
  const failedSpaces = project({ spaces: [], spacesState: 'failed' }, calls)
  assert.ok(failedSpaces.status === 'error')
  assert.equal(failedSpaces.message, 'Couldn’t load your document spaces.')
  failedSpaces.onRetry()
  assert.deepEqual(calls, [['retryPages'], ['retrySpaces']])
})

test('with the Finder’s menus a tree row carries the one menu behind a "⋯" and the gestures', () => {
  // Jakub, 2026-10-21: "nejde mazat složky v tree view (nefunguje right
  // click)". The tree drew its rows with no menu at all, so nothing could be
  // deleted from it; a phone, which has no right-click, had no way in either.
  // The fix is one menu in three places: the row's "⋯", its right-click /
  // Shift+F10 / long press (the gesture set), and the column rows it already
  // had — never a second list of items.
  const pressed: string[] = []
  const gestures = { onContextMenu: () => pressed.push('context') }
  const menus: NonNullable<DocumentsTreeInput['menus']> = {
    rowMenuButton: (row) => ({
      label: 'Actions',
      onPress: () => pressed.push(`button:${'kind' in row && row.kind === 'root' ? row.row.id : (row as KnowledgePageRecord).id}`),
    }),
    rowProps: () => ({ gestures }),
  }
  const mine = named(group(build({ menus }), 'top'), 'space:mine')
  const contracts = named(rowsOf(listed(mine.children)), 'page:contracts')

  assert.equal(contracts.gestures, gestures)
  assert.ok(contracts.menu && 'onOpen' in contracts.menu, 'the "⋯" hands its button to the Finder’s menu')
  assert.equal(contracts.menu.label, 'Actions for contracts')
  contracts.menu.onOpen(null as unknown as HTMLElement)
  assert.deepEqual(pressed, ['button:contracts'])

  // The space row gets its own: Get Info, Sharing, New folder in it.
  assert.ok(mine.menu && 'onOpen' in mine.menu)
  mine.menu.onOpen(null as unknown as HTMLElement)
  assert.deepEqual(pressed, ['button:contracts', 'button:space:mine'])

  // Without menus (a project's Docs row in the Projects menu) the row has none.
  const bare = named(rowsOf(listed(named(group(build(), 'top'), 'space:mine').children)), 'page:contracts')
  assert.equal(bare.menu, undefined)
  assert.equal(bare.gestures, undefined)
})
