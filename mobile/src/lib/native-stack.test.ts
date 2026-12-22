import assert from 'node:assert/strict'
import test from 'node:test'
import { SCREEN_BAR_ICONS, type ScreenBar, type ScreenBarItem } from '@nessie/screen-bar'
import type { NativeCopy } from '../i18n/native'
import {
  isNativeCreationAction, nativeStackBar, nativeStackSections, nativeStackTab, PAD_LIST_BAR_SLOTS,
  parseNativeStackMessage, parseNativeStackTop,
} from './native-stack'
import { TABS } from './tabs'
import { SCREEN_BAR_SF_SYMBOLS } from './native-stack-symbols'

const item = (id: string, over: Partial<ScreenBarItem> = {}): ScreenBarItem => ({
  id, label: id, accessibilityLabel: null, icon: 'search', priority: 0, collapse: 'auto', primary: false,
  disabled: false, selected: false, tone: null, badge: null, kind: 'button', submit: false, ...over,
} as ScreenBarItem)

const bar = (over: Partial<ScreenBar> = {}): ScreenBar => ({
  title: 'Board', subtitle: null, leading: { kind: 'back', label: 'Back to Projects' }, items: [], ...over,
})

test('a chosen tab says where it leads, so the app can show it before the page is there', () => {
  const projects = TABS.find(tab => tab.key === 'projects')
  assert.ok(projects)
  assert.deepEqual(nativeStackTab(projects, false, 'https://api.example'), {
    t: 'tab', key: 'projects', reselect: false, path: projects.path, endpoint: 'https://api.example',
  })
  assert.deepEqual(nativeStackTab(projects, true, 'https://api.example'), { t: 'tab', key: 'projects', reselect: true })
  assert.deepEqual(nativeStackTab(projects, false, null), { t: 'tab', key: 'projects', reselect: false })
  assert.deepEqual(nativeStackTab(undefined, false, 'https://api.example'), { t: 'tab', key: '', reselect: false })
})

test('every screen-bar icon has a system symbol', () => {
  assert.deepEqual(Object.keys(SCREEN_BAR_SF_SYMBOLS).sort(), Object.keys(SCREEN_BAR_ICONS).sort())
  for (const symbol of Object.values(SCREEN_BAR_SF_SYMBOLS)) assert.match(symbol, /^[a-z0-9]+(\.[a-z0-9]+)*$/)
})

test('a bar keeps its title, its Back and the controls that fit, in the page\'s order', () => {
  const resolved = nativeStackBar(bar({
    subtitle: 'Sprint 4',
    items: [item('filter', { icon: 'filter' }), item('share', { icon: 'share' })],
  }), 393)
  assert.equal(resolved.title, 'Board')
  assert.equal(resolved.subtitle, 'Sprint 4')
  assert.equal(resolved.leading, 'back')
  assert.equal(resolved.leadingLabel, 'Back to Projects')
  assert.deepEqual(resolved.items.map(entry => [entry.id, entry.symbol]), [
    ['filter', 'line.3.horizontal.decrease.circle'], ['share', 'square.and.arrow.up'],
  ])
  assert.deepEqual(resolved.overflow, [])
})

test('controls that do not fit fold into More, and a badge survives the fold', () => {
  const resolved = nativeStackBar(bar({
    items: [
      item('a'), item('b'), item('c'),
      item('alerts', { icon: 'notifications', badge: 3 }),
    ],
  }), 320)
  assert.ok(resolved.overflow.length > 0, 'a narrow bar overflows')
  assert.equal(resolved.items.length + resolved.overflow.length, 4, 'nothing is dropped')
  const alerts = [...resolved.items, ...resolved.overflow].find(entry => entry.id === 'alerts')
  assert.equal(alerts?.badge, 3)
})

test('a menu carries its entries, with separators and notes kept', () => {
  const resolved = nativeStackBar(bar({
    items: [item('more', {
      kind: 'menu', icon: 'ellipsis',
      entries: [
        { kind: 'item', id: 'rename', label: 'Rename', icon: 'pencil', checked: null, checkbox: false,
          disabled: false, detail: null, href: null, external: false },
        { kind: 'separator', id: 'line' },
        { kind: 'note', id: 'note', label: 'Only owners can delete' },
      ],
    } as Partial<ScreenBarItem>)],
  }), 393)
  assert.deepEqual(resolved.items[0]?.entries, [
    { kind: 'item', id: 'rename', label: 'Rename', symbol: 'pencil', checked: null, disabled: false, detail: null },
    { kind: 'separator', id: 'line' },
    { kind: 'note', id: 'note', label: 'Only owners can delete' },
  ])
})

test('a toggle reports its state and a danger tone is kept', () => {
  const resolved = nativeStackBar(bar({
    items: [item('mute', { kind: 'toggle', checked: true } as Partial<ScreenBarItem>),
      item('delete', { tone: 'danger', icon: 'trash' })],
  }), 430)
  assert.equal(resolved.items.find(entry => entry.id === 'mute')?.checked, true)
  assert.equal(resolved.items.find(entry => entry.id === 'delete')?.danger, true)
})

test('a root bar hands its title lane to the team', () => {
  const resolved = nativeStackBar(bar({ leading: { kind: 'team', label: 'Switch team' } }), 393)
  assert.equal(resolved.leading, 'team')
  assert.equal(resolved.leadingLabel, 'Switch team')
})

test('the page\'s layer messages are translated, and anything else is refused', () => {
  assert.deepEqual(
    parseNativeStackMessage({ type: 'nessie:stack-change', id: 4, direction: 'forward', from: 'a:0:x', to: 'a:1:y' }),
    { t: 'change', id: 4, direction: 'forward', from: 'a:0:x', to: 'a:1:y' })
  assert.deepEqual(parseNativeStackMessage({ type: 'nessie:stack-painted', id: 4 }), { t: 'painted', id: 4 })
  assert.deepEqual(parseNativeStackMessage({ type: 'nessie:stack-painted', key: 'k1' }), { t: 'painted', key: 'k1' })
  assert.deepEqual(
    parseNativeStackMessage({ type: 'nessie:stack-state', layerKey: 'a:1:y', swipeBack: true }),
    { t: 'state', layerKey: 'a:1:y', swipeBack: true })
  assert.deepEqual(
    parseNativeStackMessage({ type: 'nessie:stack-state', layerKey: 'a:1:y' }),
    { t: 'state', layerKey: 'a:1:y', swipeBack: false })
  assert.deepEqual(parseNativeStackMessage({ type: 'nessie:stack-list', section: 'projects' }),
    { t: 'list', section: 'projects' })
  assert.deepEqual(parseNativeStackMessage({ type: 'nessie:stack-list', section: null }), { t: 'list', section: null },
    'a section with no list of its own says so')
  for (const refused of [
    null, 'nessie:stack-change', { type: 'nessie:screen' }, { type: 'nessie:stack-list' },
    { type: 'nessie:stack-list', section: '' },
    { type: 'nessie:stack-change', id: 0, direction: 'forward', from: 'a', to: 'b' },
    { type: 'nessie:stack-change', id: 1, direction: 'sideways', from: 'a', to: 'b' },
    { type: 'nessie:stack-change', id: 1, direction: 'back', from: '', to: 'b' },
    { type: 'nessie:stack-painted' }, { type: 'nessie:stack-state', layerKey: '' },
  ]) assert.equal(parseNativeStackMessage(refused), null)
})

test('the stack reports the screen on top', () => {
  assert.deepEqual(parseNativeStackTop('{"kind":"chat","depth":1,"bar":true}'), { kind: 'chat', depth: 1, bar: true })
  assert.equal(parseNativeStackTop('{"kind":"sheet","depth":1,"bar":true}'), null)
  assert.equal(parseNativeStackTop('{"kind":"web","depth":-1,"bar":true}'), null)
  assert.equal(parseNativeStackTop('not json'), null)
})

test('an iPad column names its own number of controls instead of a width', () => {
  const shell = bar({
    leading: { kind: 'team', label: 'Switch team' },
    items: [item('back'), item('forward'), item('search'), item('alerts'),
      item('account', { kind: 'account', icon: null } as Partial<ScreenBarItem>)],
  })
  const column = nativeStackBar(shell, 1366, PAD_LIST_BAR_SLOTS)
  assert.deepEqual(column.items.map(entry => entry.id), ['account'], 'the account keeps its place')
  assert.deepEqual(column.overflow.map(entry => entry.id).sort(), ['alerts', 'back', 'forward', 'search'])
  assert.equal(nativeStackBar(shell, 1366).items.length > column.items.length, true)
})

test('the iPad\'s sections are the shell\'s tabs, with the section the page stands in beside the chosen one', () => {
  const copy = { creation: {
    message: 'Message', channel: 'Channel', project: 'Project', agent: 'Agent', ticket: 'Ticket',
    openMenu: 'Open creation menu',
  } } as unknown as NativeCopy
  const search = TABS.findIndex(tab => tab.key === 'search')
  const sections = nativeStackSections(TABS, search, { section: 'projects', path: '/projects/p1' },
    { projects: 3, channels: -1 }, copy, false)
  assert.equal(sections.selected, 'search', 'Search is open over the page')
  assert.equal(sections.current, 'projects', 'the page still stands in Projects')
  assert.deepEqual(sections.items.map(entry => entry.key), TABS.map(tab => tab.key))
  assert.equal(sections.items.find(entry => entry.key === 'projects')?.badge, 3)
  assert.equal(sections.items.find(entry => entry.key === 'channels')?.badge, 0)
  assert.equal(sections.items.find(entry => entry.key === 'channels')?.symbol, 'bubble.left')
  assert.deepEqual(sections.creation.map(entry => entry.id), ['message', 'channel', 'project', 'agent'])
  assert.equal(sections.creationLabel, 'Open creation menu')
  assert.deepEqual(
    nativeStackSections(TABS, 0, { section: 'channels', path: null }, {}, copy, true).creation.at(-1),
    { id: 'ticket', label: 'Ticket', symbol: 'ticket' }, 'a ticket is offered only where the page says it can be')
  assert.equal(isNativeCreationAction('channel'), true)
  assert.equal(isNativeCreationAction('team'), false)
})
