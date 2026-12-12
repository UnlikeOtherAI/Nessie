import assert from 'node:assert/strict'
import test from 'node:test'

import { compactNativeTabNavigationState } from './compact-native-tab-navigation'
import type { NativeTabNavigationState } from './native-shell-layout'

const state: NativeTabNavigationState = {
  index: 1,
  routes: [
    { key: 'channels', title: 'Channels' },
    { key: 'comms', title: 'Clients' },
    { key: 'projects', title: 'Projects' },
    { key: 'knowledge', title: 'Docs' },
    { badge: '2', key: 'admin', title: 'Admin' },
    { badge: '3', key: 'search', role: 'search', title: 'Search' },
  ],
}

test('iPhone keeps Clients direct and aggregates overflow attention on native More', () => {
  const iphone = compactNativeTabNavigationState(state, 'More')
  assert.deepEqual(iphone.routes.map((route) => route.key), [
    'channels', 'comms', 'projects', 'knowledge', 'more',
  ])
  assert.equal(iphone.index, 1)
  assert.deepEqual(iphone.routes[4], {
    badge: '5', key: 'more', preventsDefault: true, title: 'More',
  })
})

test('Admin and Search select More without changing their shared destination indices', () => {
  assert.equal(compactNativeTabNavigationState({ ...state, index: 4 }, 'More').index, 4)
  assert.equal(compactNativeTabNavigationState({ ...state, index: 5 }, 'More').index, 4)
})
