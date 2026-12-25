import assert from 'node:assert/strict'
import test from 'node:test'
import { parseNavigationTabs } from './navigation-tabs'
import { compactNativeTabNavigationState, createNativeTabNavigationState } from './compact-native-tab-navigation'
import { nativeTabTitles, TABS } from './tabs'

const project = '12345678-1234-4234-8234-123456789012'
const entries = [
  { id: `project:${project}`, path: `/projects/${project}`, title: 'Launch' },
  { id: 'admin', path: '/admin', title: 'Správa' },
  { id: 'channels', path: '/channels', title: 'Kanály' },
  { id: 'finance', path: '/finance', title: 'Finance' },
  { id: 'dev', path: '/dev', title: 'Počítače' },
  { id: 'search', path: '/search', title: 'Hledat' },
]

const familyEntries = [
  { id: 'family-home', path: '/family', title: 'Doma' },
  { id: 'family-chat', path: '/family/chat', title: 'Chat' },
  { id: 'family-lists', path: '/family/lists', title: 'Seznamy' },
  { id: 'family-calendar', path: '/family/calendar', title: 'Kalendář' },
  { id: 'family-notes', path: '/family/notes', title: 'Poznámky' },
  { id: 'family-helpers', path: '/family/helpers', title: 'Pomocníci' },
  { id: 'family-safe', path: '/family/safe', title: 'Trezor' },
  { id: 'family-parents', path: '/family/parents', title: 'Rodiče' },
  { id: 'family-me', path: '/family/me', title: 'Já' },
  { id: 'family-help', path: '/family/help', title: 'Nápověda' },
]

test('native family navigation keeps translated order, native icons and the first four plus More', () => {
  const tabs = parseNavigationTabs(familyEntries)!
  assert.deepEqual(tabs.map(({ key, path, title }) => ({ id: key, path, title })), familyEntries)
  assert.deepEqual(tabs.map(tab => [tab.sfSymbol, tab.materialIcon]), [
    ['house', 'home'], ['bubble.left', 'chat-bubble-outline'], ['checklist', 'checklist'],
    ['calendar', 'calendar-today'], ['note.text', 'note'], ['face.smiling', 'sentiment-satisfied'],
    ['lock', 'lock-outline'], ['person.2', 'people-outline'], ['person', 'person-outline'],
    ['questionmark.circle', 'help-outline'],
  ])
  assert.deepEqual(nativeTabTitles({ channels: 'Channels' }, tabs), tabs)
  const phone = compactNativeTabNavigationState(createNativeTabNavigationState(8, {}, tabs), 'Více')
  assert.deepEqual(phone.routes.map(route => route.key), [
    'family-home', 'family-chat', 'family-lists', 'family-calendar', 'more',
  ])
  assert.equal(phone.index, 4)
})

test('native family navigation accepts a member list without Safe and Parents', () => {
  const member = familyEntries.filter(entry => entry.id !== 'family-safe' && entry.id !== 'family-parents')
  assert.deepEqual(parseNavigationTabs(member)?.map(tab => tab.key), member.map(entry => entry.id))
})

test('native family navigation rejects mixed, repeated, unknown, wrong-path and missing-home lists', () => {
  for (const invalid of [
    [...familyEntries, entries[2]], [...entries, familyEntries[0]],
    [familyEntries[0], entries[0]], [...familyEntries, familyEntries[0]],
    [...familyEntries, { id: 'family-unknown', path: '/family/unknown', title: 'Unknown' }],
    [...familyEntries, { id: 'family-setup', path: '/family/setup', title: 'Setup' }],
    familyEntries.slice(1),
  ]) assert.equal(parseNavigationTabs(invalid), null)
  for (const entry of familyEntries) {
    for (const path of ['/channels', 'https://example.com', `${entry.path}/child`, `${entry.path}?q=1`,
      familyEntries.find(other => other.id !== entry.id)!.path]) {
      assert.equal(parseNavigationTabs(familyEntries.map(tab => tab === entry ? { ...tab, path } : tab)), null)
    }
  }
})

test('native navigation retains every work destination and its native metadata', () => {
  const work = [...TABS, ...parseNavigationTabs(entries)!.filter(tab => tab.key === 'finance' || tab.key === 'dev')]
  assert.deepEqual(parseNavigationTabs(work.map(tab => ({ id: tab.key, path: tab.path, title: tab.title }))), work)
})

test('native navigation accepts translated ordered sections and project shortcuts with fixed icons', () => {
  const tabs = parseNavigationTabs(entries)!
  assert.equal(tabs[0].sfSymbol, 'folder')
  assert.equal(tabs[0].title, 'Launch')
  const state = createNativeTabNavigationState(5, { admin: 2, search: 3 }, tabs)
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

test('native navigation accepts the Tables section with its own fixed icon', () => {
  const tabs = parseNavigationTabs([...entries, { id: 'tables', path: '/tables', title: 'Tabulky' }])!
  const tables = tabs.find(tab => tab.key === 'tables')!
  assert.equal(tables.title, 'Tabulky')
  assert.equal(tables.sfSymbol, 'tablecells')
  assert.equal(parseNavigationTabs([...entries, { id: 'tables', path: '/elsewhere', title: 'Tabulky' }]), null)
})
