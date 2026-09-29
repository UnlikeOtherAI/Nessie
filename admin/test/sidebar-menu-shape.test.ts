import assert from 'node:assert/strict'
import test from 'node:test'

import { listShape, rowHasDisclosure } from '../src/components/shared/sidebar-menu/context'
import type { SidebarMenuItem, SidebarMenuRow } from '../src/components/shared/sidebar-menu/model'

// The room a list keeps before its labels is decided by the list, so rows
// with and without a chevron or a picture line up
// (docs/plans/2026-09-28-sidebar-menu-component.md → "The spec").

const row = (id: string, extra: Partial<SidebarMenuRow> = {}): SidebarMenuRow =>
  ({ id, kind: 'row', label: id, onSelect: () => undefined, ...extra })

const children = { items: [row('child')], status: 'ready' as const }
const labels = { collapse: 'Collapse', expand: 'Expand' }

test('a row has a chevron only when the reader can open it with one', () => {
  assert.equal(rowHasDisclosure(row('plain')), false)
  assert.equal(rowHasDisclosure(row('toggle', { children, expansion: { labels, mode: 'toggle' } })), true)
  // A starred project's channels are always shown: children, and no chevron.
  assert.equal(rowHasDisclosure(row('open', { children, expansion: { mode: 'open' } })), false)
  // Clients' Inbox opens by route: the surface decides, and offers no press.
  assert.equal(
    rowHasDisclosure(row('route', { children, expansion: { expanded: true, mode: 'controlled' } })),
    false,
  )
  assert.equal(
    rowHasDisclosure(row('space', {
      children,
      expansion: { expanded: false, labels, mode: 'controlled', onToggle: () => undefined },
    })),
    true,
  )
  // An expansion with nothing to open is not a chevron.
  assert.equal(rowHasDisclosure(row('empty', { expansion: { labels, mode: 'toggle' } })), false)
})

test('a section\'s own rows keep the chevron\'s room whether or not any has one', () => {
  const pages: SidebarMenuItem[] = [row('people'), row('teams')]
  assert.equal(listShape(pages, { level: 0, sectioned: true }).slot, true)
})

test('rows under no header keep it only when one of them can be opened', () => {
  assert.equal(listShape([row('threads'), row('unread')], { level: 0, sectioned: false }).slot, false)
  const roots = [row('latest'), row('mine', { children, expansion: { labels, mode: 'toggle' } })]
  assert.equal(listShape(roots, { level: 0, sectioned: false }).slot, true)
})

test('nested rows keep it only when one of them can be opened', () => {
  // A project's channels lose no width to a chevron none of them has.
  assert.equal(listShape([row('general'), row('design')], { level: 1, sectioned: false }).slot, false)
  const sections = [row('overview'), row('boards', { children, expansion: { labels, mode: 'toggle' } })]
  assert.equal(listShape(sections, { level: 1, sectioned: false }).slot, true)
  // Children that are always shown do not make a chevron.
  const starred = [row('research', { children, expansion: { mode: 'open' } })]
  assert.equal(listShape(starred, { level: 1, sectioned: false }).slot, false)
})

test('a list keeps a picture\'s room for every row when any row has one', () => {
  const items: SidebarMenuItem[] = [
    row('new', { leading: { icon: 'plus' } }),
    row('conversation'),
    { id: 'teams', kind: 'heading', label: 'Teams' },
  ]
  assert.equal(listShape(items, { level: 1, sectioned: false }).leading, true)
  assert.equal(listShape([row('threads')], { level: 0, sectioned: false }).leading, false)
  assert.equal(listShape(items, { level: 2, sectioned: false }).level, 2)
})
