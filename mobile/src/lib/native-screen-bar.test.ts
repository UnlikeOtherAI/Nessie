import assert from 'node:assert/strict'
import test from 'node:test'
import type { ScreenBarItem } from '@nessie/screen-bar'
import {
  nativeBarMenuRows, nativeBarSheetLabel, nativeBarSheetRows, nativeScreenBarItemSlots,
  nativeScreenBarSlotBudget, nativeTabletBarRowWidth, nativeTabletBarSlotBudget, partitionNativeScreenBarItems,
} from './native-screen-bar'

const item = (id: string, overrides: Partial<ScreenBarItem> = {}): ScreenBarItem => ({
  id, kind: 'button', label: id, accessibilityLabel: null, icon: 'plus', priority: 10,
  collapse: 'auto', primary: false, disabled: false, selected: false, tone: null, badge: null,
  submit: false, ...overrides,
} as ScreenBarItem)
const account = item('account', { kind: 'account', icon: null })
const focus = item('focus', { kind: 'focus', checked: false, icon: null })

test('width budgets preserve four root slots and two or three detail slots', () => {
  for (const width of [375, 390, 404, 409, 413]) {
    assert.equal(nativeScreenBarSlotBudget(width, { kind: 'team', label: 'Team' }), 4)
    assert.equal(nativeScreenBarSlotBudget(width, { kind: 'back', label: 'Back' }), 2)
  }
  assert.equal(nativeScreenBarSlotBudget(414, { kind: 'back', label: 'Back' }), 3)
  assert.equal(nativeScreenBarSlotBudget(800, null), 3)
})

test('Channels retains Recents, Alerts, Focus and account; every other root omits Focus', () => {
  const channels = partitionNativeScreenBarItems([item('recents'), item('alerts'), account, focus], 4)
  assert.deepEqual(channels.visible.map((entry) => entry.id), ['recents', 'alerts', 'focus', 'account'])
  assert.equal(channels.overflow.length, 0)
  const projects = partitionNativeScreenBarItems([item('recents'), item('alerts'), account], 4)
  assert.deepEqual(projects.visible.map((entry) => entry.id), ['recents', 'alerts', 'account'])
})

test('a root with page tools reserves More and keeps the avatar trailing', () => {
  const result = partitionNativeScreenBarItems([
    item('recents', { priority: 5 }), item('alerts', { priority: 4 }), account,
    item('sort', { priority: 80 }), item('new', { primary: true, priority: 100 }),
  ], 4)
  assert.deepEqual(result.visible.map((entry) => entry.id), ['new', 'sort', 'account'])
  assert.deepEqual(result.overflow.map((entry) => entry.id), ['recents', 'alerts'])
})

test('identity slots follow item kinds while ids remain opaque dispatch keys', () => {
  const result = partitionNativeScreenBarItems([
    item('account'), item('focus'), { ...account, id: 'person-menu' }, { ...focus, id: 'quiet-mode' },
  ], 3)
  assert.deepEqual(result.visible.map((entry) => entry.id), ['quiet-mode', 'person-menu'])
  assert.deepEqual(result.overflow.map((entry) => entry.id), ['account', 'focus'])
})

test('primary and collapse ordering stay inside the budget with guaranteed overflow', () => {
  const result = partitionNativeScreenBarItems([
    item('low', { priority: 1 }), item('pinned', { collapse: 'never', priority: 2 }),
    item('high', { priority: 100 }), item('primary', { primary: true, priority: 0 }),
  ], 3)
  assert.deepEqual(result.visible.map((entry) => entry.id), ['primary', 'pinned'])
  assert.deepEqual(result.overflow.map((entry) => entry.id), ['high', 'low'])
  assert.equal(result.visible.reduce((count, entry) => count + nativeScreenBarItemSlots(entry), 1), 3)
})

test('text primary takes two slots, so the smallest detail keeps it in More when necessary', () => {
  const save = item('save', { primary: true, icon: null })
  assert.equal(nativeScreenBarItemSlots(save), 2)
  const result = partitionNativeScreenBarItems([save, item('other')], 2)
  assert.deepEqual(result.visible.map((entry) => entry.id), ['other'])
  assert.deepEqual(result.overflow.map((entry) => entry.id), ['save'])
})

test('Alerts text actions use two slots each and move to More on a narrow phone', () => {
  const unread = item('unread', { kind: 'toggle', checked: false, icon: null, label: 'Unread only' })
  const markRead = item('mark-read', { icon: null, label: 'Mark all read' })

  assert.equal(nativeScreenBarItemSlots(unread), 2)
  assert.equal(nativeScreenBarItemSlots(markRead), 2)
  assert.deepEqual(partitionNativeScreenBarItems([unread, markRead], 2), {
    visible: [], overflow: [unread, markRead],
  })
  assert.deepEqual(partitionNativeScreenBarItems([unread, markRead], 3), {
    visible: [unread], overflow: [markRead],
  })
})

test('every item stays reachable, including a disabled primary and all six kinds', () => {
  const items = [item('save', { primary: true, disabled: true }),
    item('menu', { kind: 'menu', entries: [] }), item('link', { kind: 'link', href: '/docs', external: false }),
    item('toggle', { kind: 'toggle', checked: true }), account, focus]
  const result = partitionNativeScreenBarItems(items, 4)
  assert.deepEqual([...result.visible, ...result.overflow].map((entry) => entry.id).sort(),
    items.map((entry) => entry.id).sort())
  assert.ok(result.visible.some((entry) => entry.id === 'focus'))
  assert.ok(result.visible.some((entry) => entry.id === 'account'))
  assert.equal(nativeBarSheetRows(result.visible).find((row) => row.id === 'save')?.disabled, true)
})

test('every reduced tablet mode retains the pinned controls and a More slot', () => {
  for (const mode of ['compact', 'icons'] as const) {
    const result = partitionNativeScreenBarItems([item('search'), item('alerts'), focus, account],
      nativeTabletBarSlotBudget(mode))
    assert.deepEqual(result.visible.map((entry) => entry.id), ['focus', 'account'])
    assert.deepEqual(result.overflow.map((entry) => entry.id), ['search', 'alerts'])
  }
  assert.equal(partitionNativeScreenBarItems([item('search'), item('alerts'), focus, account],
    nativeTabletBarSlotBudget('full')).overflow.length, 0)
})

test('sheets preserve separators, notes, checkbox state, disabled rows and details', () => {
  const rows = nativeBarMenuRows([
    { kind: 'item', id: 'recent', label: 'Newest', icon: null, checked: true, checkbox: true,
      disabled: true, detail: 'Created first', href: null, external: false },
    { kind: 'separator', id: 'sep' }, { kind: 'note', id: 'note', label: 'Visible to the team' },
  ])
  assert.equal(nativeBarSheetLabel(rows[0]!), '✓ Newest\nCreated first')
  assert.equal(rows[0]?.disabled, true)
  assert.equal(rows[1]?.kind, 'separator')
  assert.equal(rows[2]?.label, 'Visible to the team')
  assert.equal(nativeBarSheetRows([item('Alerts', { badge: 3 })])[0]?.label, 'Alerts (3)')
})

test('tablet chrome has an explicit width for More, Focus, account and surface padding', () => {
  const items = [item('search'), item('alerts'), focus, account]
  assert.equal(nativeTabletBarRowWidth(items, 'icons'), 3 * 44 + 8)
  assert.equal(nativeTabletBarRowWidth(items, 'compact'), 3 * 44 + 8)
  assert.equal(nativeTabletBarRowWidth(items, 'full'), 4 * 44 + 8)
  assert.equal(nativeTabletBarRowWidth([item('save', { primary: true, icon: null }), account], 'full'), 3 * 44 + 8)
})
