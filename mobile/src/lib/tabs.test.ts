import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_TAB_KEY,
  nativeTabTitles,
  TABS,
  tabIndexForSection,
  type TabKey,
} from './tabs'

const indexOfKey = (key: string): number => TABS.findIndex((tab) => tab.key === key)

test('tabIndexForSection maps each nessie:screen section to its own tab', () => {
  assert.equal(tabIndexForSection('channels'), indexOfKey('channels'))
  assert.equal(tabIndexForSection('comms'), indexOfKey('comms'))
  assert.equal(tabIndexForSection('projects'), indexOfKey('projects'))
  assert.equal(tabIndexForSection('knowledge'), indexOfKey('knowledge'))
  assert.equal(tabIndexForSection('admin'), indexOfKey('admin'))
  assert.equal(tabIndexForSection('search'), indexOfKey('search'))
})

// Defensive against a stale or future admin build reporting a section this
// build does not know about — TypeScript's ScreenSection union covers every
// real case, so this exercises the runtime fallback only.
test('tabIndexForSection falls back to Channels for an unrecognized section', () => {
  assert.equal(tabIndexForSection('unknown-section' as unknown as TabKey), 0)
})

test('the cold-start default is the Channels tab, before the first nessie:screen message', () => {
  assert.equal(DEFAULT_TAB_KEY, 'channels')
  assert.equal(tabIndexForSection(DEFAULT_TAB_KEY), indexOfKey('channels'))
})

// The iPad strip draws localized copies, which are never entries of TABS; an
// identity lookup gave every button -1, so one tap selected them all.
test('a localized tab resolves to its own index by key', () => {
  const labels = Object.fromEntries(
    TABS.map((tab) => [tab.key, `localized ${tab.key}`]),
  ) as Record<TabKey, string>
  const localized = nativeTabTitles(labels)

  assert.ok(localized.every((tab) => !TABS.includes(tab)))
  assert.deepEqual(
    localized.map((tab) => tabIndexForSection(tab.key)),
    TABS.map((_, index) => index),
  )
})

test('native Comms has its own tab without displacing Admin or Search', () => {
  assert.deepEqual(TABS.map((tab) => tab.key), [
    'channels', 'comms', 'projects', 'knowledge', 'admin', 'search',
  ])
  assert.equal(TABS[indexOfKey('comms')]?.path, '/comms')
  assert.equal(TABS[indexOfKey('comms')]?.title, 'Clients')
  assert.equal(TABS[indexOfKey('search')]?.role, 'search')
})
