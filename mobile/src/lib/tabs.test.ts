import assert from 'node:assert/strict'
import test from 'node:test'

import { nativeTabTitles, TABS, type TabKey } from './tabs'

test('a translated tab keeps its key, address and icons', () => {
  const labels = Object.fromEntries(
    TABS.map((tab) => [tab.key, `localized ${tab.key}`]),
  ) as Record<TabKey, string>

  assert.deepEqual(nativeTabTitles(labels), TABS.map((tab) => ({ ...tab, title: `localized ${tab.key}` })))
})

test('native Comms has its own tab without displacing Admin or Search', () => {
  assert.deepEqual(TABS.map((tab) => tab.key), [
    'channels', 'comms', 'projects', 'knowledge', 'admin', 'search',
  ])
  assert.equal(TABS[1]?.path, '/comms')
  assert.equal(TABS[1]?.title, 'Clients')
  assert.equal(TABS[5]?.role, 'search')
})
