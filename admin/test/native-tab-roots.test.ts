import assert from 'node:assert/strict'
import { test } from 'node:test'

import { NAV_ITEMS } from '../src/navigation/nav-items.js'
import { nativeTabRoot } from '../src/navigation/native-tab-roots.js'

test("an installed pre-overhaul app's Admin tab address opens Admin, not Your settings", () => {
  assert.equal(nativeTabRoot('/settings'), '/admin')
})

test('every current tab root opens itself', () => {
  for (const item of NAV_ITEMS) assert.equal(nativeTabRoot(item.to), item.to, item.id)
})

test('only the exact old tab address is mapped: Your settings pages stay where they are', () => {
  for (const path of ['/settings/profile', '/settings/accounts', '/settings/status', '/admin/agents', '/channels/abc']) {
    assert.equal(nativeTabRoot(path), path)
  }
})
