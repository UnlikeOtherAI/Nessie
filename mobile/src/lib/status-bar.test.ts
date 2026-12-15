import assert from 'node:assert/strict'
import test from 'node:test'

import {
  statusBarStyleForNativeBackdrop,
  statusBarStyleForScheme,
} from './status-bar'

test('uses dark status indicators for light themes and light indicators for dark themes', () => {
  assert.equal(statusBarStyleForScheme('light'), 'dark')
  assert.equal(statusBarStyleForScheme('dark'), 'light')
})

test('keeps the existing status indicator style for an unavailable color scheme', () => {
  assert.equal(statusBarStyleForScheme(undefined), null)
  assert.equal(statusBarStyleForScheme('unsupported'), null)
})

test('status indicators follow the native backdrop, including the light sign-in frame', () => {
  assert.equal(statusBarStyleForNativeBackdrop(false), 'dark')
  assert.equal(statusBarStyleForNativeBackdrop(true), 'light')
})
