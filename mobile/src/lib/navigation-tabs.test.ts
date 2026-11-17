import assert from 'node:assert/strict'
import test from 'node:test'
import { navigationTabIndex, parseNavigationTabs } from './navigation-tabs'
import { applyNativeTabIndexChange } from './native-tab-index-change'
import { createNativeTabNavigationState } from './native-shell-layout'
import { compactNativeTabNavigationState } from './compact-native-tab-navigation'

const project = '12345678-1234-4234-8234-123456789012'
const entries = [
  { id: `project:${project}`, path: `/projects/${project}`, title: 'Launch' },
  { id: 'admin', path: '/admin', title: 'Správa' },
  { id: 'channels', path: '/channels', title: 'Kanály' },
  { id: 'finance', path: '/finance', title: 'Finance' },
  { id: 'dev', path: '/dev', title: 'Počítače' },
  { id: 'search', path: '/search', title: 'Hledat' },
]

test('native navigation accepts translated ordered sections and project shortcuts with fixed icons', () => {
  const tabs = parseNavigationTabs(entries)!
  assert.equal(tabs[0].sfSymbol, 'folder')
  assert.equal(tabs[0].title, 'Launch')
  assert.equal(navigationTabIndex(tabs, 'projects', `/projects/${project}/boards/board`), 0)
  assert.equal(navigationTabIndex(tabs, 'admin', '/admin/agents'), 1)
  assert.equal(navigationTabIndex(tabs, 'unknown'), 2)
  const state = createNativeTabNavigationState(5, { admin: 2, search: 3 }, undefined, tabs)
  assert.deepEqual(state.routes.map(route => route.title), entries.map(entry => entry.title))
  const phone = compactNativeTabNavigationState(state, 'Více')
  assert.equal(phone.index, 4); assert.equal(phone.routes[4].badge, '3')
})

test('native navigation rejects URLs, forged shortcuts, unknown sections, duplicate and unbounded lists', () => {
  for (const invalid of [[], [...entries, entries[0]], Array(81).fill(entries[0]),
    [{ ...entries[0], path: '/admin' }, entries[2]],
    [{ ...entries[0], path: 'https://example.com' }, entries[2]],
    [{ ...entries[2], id: 'other' }], [{ ...entries[2], title: '' }],
    [{ ...entries[2], title: 'x'.repeat(301) }], [entries[0]]]) {
    assert.equal(parseNavigationTabs(invalid), null)
  }
})

test('a native tab press follows the ordered destination and preserves project identity', () => {
  const scripts: string[] = []
  const selections: number[] = []
  const input = { tabs: parseNavigationTabs(entries)!, next: 0, isIpad: false,
    closeSearchOverlay: () => {}, closeTransientMenus: () => {}, dismissNativeMenus: () => {},
    openSearchOverlay: () => {}, navigateTo: () => {}, runScript: (value: string) => scripts.push(value),
    setIndex: (value: number) => selections.push(value) }
  applyNativeTabIndexChange(input)
  assert.ok(scripts[0].includes(`/projects/${project}`)); assert.deepEqual(selections, [0])
  applyNativeTabIndexChange({ ...input, next: 99 })
  assert.equal(scripts.length, 1)
})

test('native navigation accepts the Tables section with its own fixed icon', () => {
  const tabs = parseNavigationTabs([...entries, { id: 'tables', path: '/tables', title: 'Tabulky' }])!
  const tables = tabs.find(tab => tab.key === 'tables')!
  assert.equal(tables.title, 'Tabulky')
  assert.equal(tables.sfSymbol, 'tablecells')
  assert.equal(navigationTabIndex(tabs, 'tables', '/tables/abc'), tabs.indexOf(tables))
  assert.equal(parseNavigationTabs([...entries, { id: 'tables', path: '/elsewhere', title: 'Tabulky' }]), null)
})
