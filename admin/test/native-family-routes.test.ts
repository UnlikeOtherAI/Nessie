import assert from 'node:assert/strict'
import test from 'node:test'

import { NATIVE_FAMILY_SECTIONS } from '@nessie/screen-bar'
import {
  isAndroidNativePage, nativeFamilySections, nativeStackForm, supportsAndroidPages, type NativeShellInfo,
} from '../src/lib/native-shell'
import {
  isNativeFamilyRoute, nativeFamilySectionOf, replacesNativeFamilyLocation,
} from '../src/navigation/native-family-routes'

const API = 'https://api.example.test'
const all = [...NATIVE_FAMILY_SECTIONS]

/** The page's API is `window.location.origin` when no base address was built in. */
const withOrigin = <T>(run: () => T): T => {
  const scope = globalThis as { window?: unknown }
  const before = scope.window
  scope.window = { location: { origin: API } }
  try { return run() } finally { scope.window = before }
}

const iphone: NativeShellInfo = {
  app: 'family', platform: 'ios', formFactor: 'phone', chatPreview: 2, nativeStack: 1, chatApiOrigin: API,
  nativeFamily: all,
}
const android: NativeShellInfo = {
  app: 'family', platform: 'android', formFactor: 'phone', androidPages: 2, chatApiOrigin: API, nativeFamily: all,
}

test('a family address names its native section', () => {
  assert.equal(nativeFamilySectionOf('/family/lists'), 'lists')
  assert.equal(nativeFamilySectionOf('/family'), 'home')
  assert.equal(nativeFamilySectionOf('/family/lists/board-1'), 'list')
  assert.equal(nativeFamilySectionOf('/family/safe'), 'safe')
})

test('only a section the build advertised is handed over', () => {
  const sections = new Set<string>(all)
  assert.equal(isNativeFamilyRoute('/family/lists', new Set()), false)
  assert.equal(isNativeFamilyRoute('/family/lists', new Set(['calendar'])), false)
  assert.equal(isNativeFamilyRoute('/family/lists', sections), true)
  assert.equal(isNativeFamilyRoute('/family/calendar?new=2026-12-24', sections), true)
  assert.equal(isNativeFamilyRoute('/family/calendar?new=soon', sections), false)
  assert.equal(isNativeFamilyRoute('/family', sections), true)
  assert.equal(isNativeFamilyRoute('/family/safe', new Set(['lists'])), false)
  assert.equal(isNativeFamilyRoute('/family/chat/11111111-1111-4111-8111-111111111111', sections), true)
  assert.equal(isNativeFamilyRoute('/family/lists#x', sections), false)
})

test('a native screen changing its own query replaces the entry it stands on', () => {
  assert.equal(replacesNativeFamilyLocation('/family/calendar?new=2026-12-24', '/family/calendar'), true)
  assert.equal(replacesNativeFamilyLocation('/family/calendar', '/family/lists'), false)
  assert.equal(replacesNativeFamilyLocation('/family/calendar', '/family/calendar?week=2'), false)
  assert.equal(replacesNativeFamilyLocation('/family/safe', '/family/safe?tab=documents'), true)
  assert.equal(replacesNativeFamilyLocation('/family/safe', '/family/safe?page=2'), false)
})

test('the Nessie Family app on an iPhone and an iPad draws its sections in the system stack', () => withOrigin(() => {
  assert.equal(nativeStackForm(iphone), 'phone')
  assert.equal(nativeStackForm({ ...iphone, formFactor: 'ipad' }), 'pad')
  assert.deepEqual([...nativeFamilySections(iphone)].sort(), [...all].sort())
  assert.equal(nativeFamilySections({ ...iphone, chatApiOrigin: 'https://other.example.test' }).size, 0)
  assert.equal(nativeFamilySections({ ...iphone, nativeStack: undefined, chatPreview: undefined }).size, 0)
}))

test('the Nessie Family app on Android draws its sections as pages, on a phone and a tablet', () => withOrigin(() => {
  assert.equal(supportsAndroidPages(android), true)
  assert.equal(supportsAndroidPages({ ...android, formFactor: 'tablet' }), true)
  assert.equal(isAndroidNativePage('/family/lists', android), true)
  assert.equal(isAndroidNativePage('/family/lists/board-1', android), true)
  assert.equal(isAndroidNativePage('/family/safe', android), true)
  assert.equal(isAndroidNativePage('/family/unknown', android), false)
  assert.equal(isAndroidNativePage('/family/lists', { ...android, nativeFamily: ['calendar'] }), false)
  assert.equal(supportsAndroidPages({ ...android, nativeFamily: [] }), false)
}))

test('the family app draws nothing of the work app, and the work app nothing of the family', () => withOrigin(() => {
  assert.equal(isAndroidNativePage('/alerts', android), false)
  assert.equal(isAndroidNativePage('/projects/directory', android), false)
  const work: NativeShellInfo = { ...android, app: 'nessie', nativeFamily: all, nativeProjects: ['directory'] }
  assert.equal(isAndroidNativePage('/family/lists', work), false)
  assert.equal(nativeFamilySections(work).size, 0)
  assert.equal(nativeFamilySections({ ...iphone, app: 'nessie' }).size, 0)
  assert.equal(isAndroidNativePage('/alerts', work), true)
}))
