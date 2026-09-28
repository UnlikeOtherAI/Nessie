import assert from 'node:assert/strict'
import test from 'node:test'

import { iphoneMoreChoiceTabIndex, iphoneTabNavigationState } from './iphone-tab-navigation'
import type { NativeTabNavigationState } from './native-shell-layout'

const state: NativeTabNavigationState = {
  index: 1,
  routes: [
    { key: 'channels', title: 'Channels' },
    { key: 'comms', title: 'Clients' },
    { key: 'projects', title: 'Projects' },
    { key: 'knowledge', title: 'Knowledge' },
    { badge: '2', key: 'admin', title: 'Admin' },
    { badge: '3', key: 'search', role: 'search', title: 'Search' },
  ],
}

test('iPhone keeps Clients direct and aggregates overflow attention on native More', () => {
  const iphone = iphoneTabNavigationState(state, 'More')
  assert.deepEqual(iphone.routes.map((route) => route.key), [
    'channels', 'comms', 'projects', 'knowledge', 'more',
  ])
  assert.equal(iphone.index, 1)
  assert.deepEqual(iphone.routes[4], {
    badge: '5', key: 'more', preventsDefault: true, title: 'More',
  })
})

test('Admin and Search select More without changing their shared destination indices', () => {
  assert.equal(iphoneTabNavigationState({ ...state, index: 4 }, 'More').index, 4)
  assert.equal(iphoneTabNavigationState({ ...state, index: 5 }, 'More').index, 4)
  assert.equal(iphoneMoreChoiceTabIndex(0), 4)
  assert.equal(iphoneMoreChoiceTabIndex(1), 5)
})

test('cancelling or dismissing More preserves the current section', () => {
  assert.equal(iphoneMoreChoiceTabIndex(2), null)
  assert.equal(iphoneMoreChoiceTabIndex(-1), null)
})
