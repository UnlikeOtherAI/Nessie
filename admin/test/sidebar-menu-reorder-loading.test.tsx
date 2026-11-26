import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { JSDOM } from 'jsdom'
import { MemoryRouter } from 'react-router-dom'

import { readMenuColumn } from '../src/components/shared/interface/menu-column'
import { SidebarMenuContext, type SidebarMenuContextValue } from '../src/components/shared/sidebar-menu/context'
import type { SidebarMenuChildren, SidebarMenuRow } from '../src/components/shared/sidebar-menu/model'
import { SidebarMenuChildrenView } from '../src/components/shared/sidebar-menu/SidebarMenuList'
import { stubResizeObserver } from './support/resize-observer-stub'

// A movable list is the only part of the sidebar that needs the drag library,
// so the library loads when one is drawn (docs/standards/admin/first-load.md).
// Until it arrives the list is drawn as it will be, so nothing moves when the
// rows become movable.

const row = (id: string, extra: Partial<SidebarMenuRow> = {}): SidebarMenuRow =>
  ({ id, kind: 'row', label: `Mailbox ${id}`, onSelect: () => undefined, ...extra })

const context: SidebarMenuContextValue = {
  expansion: { isExpanded: (_id, fallback) => fallback, toggle: () => undefined },
  menuId: 'clients', menuLabel: 'Clients', openMenuRowId: null, prewarm: () => undefined,
  setOpenMenuRowId: () => undefined, touch: false, unreadLabel: (count) => `Unread (${count})`,
}

const movable = (onReorder: (ids: string[]) => void = () => undefined): SidebarMenuChildren => ({
  status: 'ready',
  items: [row('fixed'), row('a'), row('b', { disabled: true }), row('c')],
  reorder: { ids: ['a', 'b', 'c'], onReorder, handleLabel: (label) => `Move ${label}`,
    instructions: 'Press space to pick up a mailbox.', announcement: (label) => label, cancelled: (label) => label },
})

const withDom = async (run: (dom: JSDOM, root: import('react-dom/client').Root) => Promise<void>): Promise<void> => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://nessie.example/clients', pretendToBeVisual: true })
  stubResizeObserver(dom.window as unknown as Window & typeof globalThis)
  const globals = globalThis as unknown as Record<string, unknown>
  // `Event` too: the movable list announces its page-assistant tools on the document.
  const replaced = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node,
    Event: dom.window.Event, ResizeObserver: dom.window.ResizeObserver,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true }
  const previous = new Map(Object.keys(replaced).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  for (const [key, value] of Object.entries(replaced)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  // React DOM reads the window when first loaded, so it is loaded after the DOM exists.
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root')!)
  try {
    await run(dom, root)
  } finally {
    await act(async () => root.unmount())
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globals[key]
    }
    dom.window.close()
  }
}

const drawn = (dom: JSDOM) => {
  const list = dom.window.document.querySelector('.sidebar-menu-list')!
  return {
    labels: [...list.querySelectorAll('[data-menu-item="row"]')].map((item) => item.getAttribute('data-menu-label')),
    movable: [...list.querySelectorAll('.sidebar-menu-sortable')].map((item) => [
      item.getAttribute('data-sidebar-reorder-id'), item.getAttribute('data-sidebar-reorder-disabled'),
      item.querySelectorAll('.sidebar-menu-drag-handle').length,
    ]),
    handles: [...list.querySelectorAll('button[data-menu-part="drag-handle"]')]
      .map((handle) => handle.getAttribute('aria-label')),
  }
}

test('a movable list is drawn in place before the drag library arrives, then its rows take their handles', async () => {
  await withDom(async (dom, root) => {
    const view = (
      <MemoryRouter initialEntries={['/clients']}>
        <SidebarMenuContext.Provider value={context}>
          <SidebarMenuChildrenView level={1} sectioned={false} state={movable()} />
        </SidebarMenuContext.Provider>
      </MemoryRouter>
    )
    // Rendering alone, with nothing awaited: what a person sees first.
    act(() => root.render(view))
    const before = drawn(dom)
    assert.deepEqual(before.labels, ['Mailbox fixed', 'Mailbox a', 'Mailbox b', 'Mailbox c'])
    assert.deepEqual(before.movable, [['a', null, 1], ['b', 'true', 1], ['c', null, 1]],
      'each movable row stands in its wrapper with room for its handle')
    assert.deepEqual(before.handles, [], 'a handle that cannot move a row yet is not offered as one')

    await act(async () => { await import('../src/components/shared/sidebar-menu/SidebarMenuReorder') })
    const after = drawn(dom)
    assert.deepEqual(after.labels, before.labels)
    assert.deepEqual(after.movable, before.movable)
    assert.deepEqual(after.handles, ['Move Mailbox a', 'Move Mailbox b', 'Move Mailbox c'])
  })
})

test('a published menu row preserves the mounted row’s status and accessible counts', async () => {
  await withDom(async (dom, root) => {
    const accessories = [{ icon: 'lock', label: 'Only you' }]
    const item = row('personal', { accessories, badge: { count: 1, label: '1 needs attention' },
      count: { text: '4+', label: 'At least 4 open' }, hint: 'Personal', selection: 'current',
      star: { label: 'Remove from Starred', onToggle: () => undefined, starred: true }, unread: 3 })
    await act(async () => root.render(
      <MemoryRouter>
        <SidebarMenuContext.Provider value={context}>
          <div data-sidebar-menu="clients">
            <SidebarMenuChildrenView level={0} sectioned={false} state={{ items: [item], status: 'ready' }} />
          </div>
        </SidebarMenuContext.Provider>
      </MemoryRouter>,
    ))
    const element = dom.window.document.querySelector<HTMLElement>('[data-sidebar-menu]')!
    Object.defineProperty(dom.window.HTMLElement.prototype, 'getClientRects', {
      configurable: true,
      value: () => [new dom.window.DOMRect(0, 0, 100, 24)],
    })
    const entry = readMenuColumn(element, element, 'clients', 'Clients')?.model.entries[0]
    assert.ok(entry)
    assert.deepEqual(entry.accessories, accessories)
    assert.equal(entry.badgeLabel, '1 needs attention')
    assert.equal(entry.countLabel, 'At least 4 open')
    assert.equal(entry.hint, 'Personal')
    assert.equal(entry.selected, true)
    assert.equal(entry.starred, true)
    assert.equal(entry.unreadLabel, 'Unread (3)')
  })
})
