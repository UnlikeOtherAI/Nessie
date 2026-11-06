import assert from 'node:assert/strict'
import test from 'node:test'
import { isValidElement } from 'react'
import type { KnowledgeRoot } from '@nessie/schemas'
import type { DocumentsTreeInput } from '../src/components/features/knowledge/finder/buildDocumentsTreeModel'
import type { KnowledgePageRecord } from '../src/facades/knowledge/hooks'
import { isSidebarBranch, type SidebarMenuItem, type SidebarMenuModel } from '../src/components/shared/sidebar-menu/model'
import { ROOT, page, build, listed, rowsOf, group, named, press, type Calls } from './support/documents-tree-model'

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

test('the tree stands in the Finder’s pane and lists the roots in their four groups', () => {
  const model = build()

  assert.equal(model.id, 'documents')
  assert.equal(model.frame, 'pane')
  assert.deepEqual(model.groups.map((held) => [held.id, held.header?.label, held.domId]), [
    ['top', undefined, undefined],
    ['projects', 'Projects', 'finder-projects'],
    ['agents', 'Agents', 'finder-agents'],
    ['spaces', 'Spaces', 'finder-spaces'],
  ])
  assert.deepEqual(group(model, 'top').map((row) => [row.label, row.leading]), [
    ['Latest', { icon: 'history' }],
    ['Shared with me', { icon: 'share' }],
    ['My Documents', { icon: 'home' }],
  ])
  assert.deepEqual(group(model, 'projects').map((row) => row.label), ['Delivery'])
  assert.deepEqual(group(model, 'agents').map((row) => row.label), ['CTO documents'])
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

test('agents are direct category rows and keep their document entry points', () => {
  const calls: Calls = []
  const model = build({ openSpaceId: 'home-cto', selectedSpaceId: 'home-cto' }, calls)
  const homes = group(model, 'agents')
  assert.deepEqual(homes.map(row => row.id), ['space:home-cto'])
  assert.equal(homes[0]?.selection, 'current')
  assert.equal(homes[0]?.data?.['data-finder-row'], 'home-cto')
  assert.ok(isValidElement(homes[0]?.leading))
  if (homes[0]) press(homes[0])
  assert.deepEqual(calls.map(([name, first]) => [name, (first as { spaceId?: string })?.spaceId]), [
    ['reopenSpace', undefined], ['openAgent', 'home-cto'],
  ])
})

test('more agents than the tree lists says so under them', () => {
  const model = build({
    activeRootRowId: 'virtual:agents',
    root: { ...ROOT, agentHomesTruncated: true } as KnowledgeRoot,
  })
  const items = listed(model.groups.find(group => group.id === 'agents')!.items)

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
  assert.deepEqual(pressed, ['button:contracts', 'button:mine'])

  // Without menus (a project's Docs row in the Projects menu) the row has none.
  const bare = named(rowsOf(listed(named(group(build(), 'top'), 'space:mine').children)), 'page:contracts')
  assert.equal(bare.menu, undefined)
  assert.equal(bare.gestures, undefined)
})
