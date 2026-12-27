import assert from 'node:assert/strict'
import test from 'node:test'
import { isValidElement } from 'react'
import { buildProjectDocumentsChildren, type ProjectDocumentsInput } from '../src/components/features/knowledge/finder/buildProjectDocumentsChildren'
import type { SidebarMenuChildren } from '../src/components/shared/sidebar-menu/model'
import i18n from '../src/i18n/i18n.js'
import { PAGES, listed, rowsOf, named, press, type Calls } from './support/documents-tree-model'

// ─── A project's documents, under its Docs row in the Projects menu ────────

const project = (overrides: Partial<ProjectDocumentsInput> = {}, calls: Calls = []): SidebarMenuChildren => {
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]) }
  return buildProjectDocumentsChildren({
    browseTo: record('browse'),
    createFolderColumnKey: null,
    createFolderPending: false,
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
    sharedByLinkLabel: 'Shared by link',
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
  assert.deepEqual(named(top, 'page:notes').accessories, [
    { label: i18n.getFixedT('en-GB', 'knowledgeFinder')('draftNotPublished'), text: 'Draft', warning: true },
    { label: 'Shared by link', text: 'Shared by link' },
  ])

  press(named(top, 'page:diagram.png'))
  press(named(top, 'page:empty'))
  assert.deepEqual(calls, [
    ['openDocument', PAGES[4], ['diagram.png']],
    ['browse', ['empty']],
  ])
})

test('a project’s new folder is drawn where it will be made', async () => {
  const [first] = listed(project({ createFolderColumnKey: 'space:delivery' }))
  assert.equal(first?.kind, 'field')
  const calls: Calls = []
  const contracts = named(rowsOf(listed(project({
    createFolderColumnKey: 'folder:contracts', selectedPageId: 'notes',
  }, calls))), 'page:contracts')
  const [field] = listed(contracts.children)
  assert.ok(field?.kind === 'field')
  const inline = field.render()
  assert.ok(isValidElement<{ onSubmit: (name: string) => Promise<void> | void }>(inline))
  await inline.props.onSubmit('Renewals')
  assert.deepEqual(calls, [['submitFolder', 'contracts', 'Renewals']])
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
