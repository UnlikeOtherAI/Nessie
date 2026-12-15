import assert from 'node:assert/strict'
import test from 'node:test'
import { screenBarFixtures } from '@nessie/screen-bar'
import { nativeScreenBarMenuItems, nativeScreenBarMenuRequest } from '../src/navigation/native-screen-bar-menu'
import { publishScreenBar, publishCurrentLayerKey, resetScreenBars, unpublishScreenBar } from '../src/navigation/screen-bar'

test('menu requests reject retained layers, unknown sources and disabled menus', () => {
  resetScreenBars()
  const bar = screenBarFixtures['channels-root']!
  publishScreenBar('root', 'page', { bar, handlers: {}, onBack: null })
  publishCurrentLayerKey('detail')
  assert.equal(nativeScreenBarMenuRequest('root', 'recents'), null)
  publishCurrentLayerKey('root')
  assert.equal(nativeScreenBarMenuRequest('root', 'unknown'), null)
  assert.equal(nativeScreenBarMenuRequest('root', 'account'), null)
  assert.equal(nativeScreenBarMenuRequest('root', null, ['recents', 'unknown']), null)
  assert.equal(nativeScreenBarMenuRequest('root', null, ['recents', 'recents']), null)
  const menu = bar.items.find((item) => item.id === 'recents')!
  publishScreenBar('root', 'page', { bar: { ...bar, items: [{ ...menu, disabled: true }] }, handlers: {}, onBack: null })
  assert.equal(nativeScreenBarMenuRequest('root', 'recents'), null)
  resetScreenBars()
})

test('open menus use live entries but cannot survive publisher replacement, retirement or navigation', () => {
  resetScreenBars()
  const bar = screenBarFixtures['channels-root']!
  publishScreenBar('root', 'page', { bar, handlers: {}, onBack: null })
  publishCurrentLayerKey('root')
  const request = nativeScreenBarMenuRequest('root', 'recents')!
  assert.ok(request)
  const menu = bar.items.find((item) => item.kind === 'menu')!
  publishScreenBar('root', 'page', { bar: { ...bar, items: [{ ...menu, label: 'Updated' }] }, handlers: {}, onBack: null })
  assert.equal(nativeScreenBarMenuItems(request)?.[0]?.label, 'Updated')
  publishScreenBar('root', 'overlay', { bar, handlers: {}, onBack: null })
  assert.equal(nativeScreenBarMenuItems(request), null)
  unpublishScreenBar('root', 'overlay')
  publishCurrentLayerKey('next')
  assert.equal(nativeScreenBarMenuItems(request), null)
  publishCurrentLayerKey('root')
  unpublishScreenBar('root', 'page')
  assert.equal(nativeScreenBarMenuItems(request), null)
  resetScreenBars()
})

test('tablet More resolves the native partition ids in order and retains disabled actions', () => {
  resetScreenBars()
  const bar = screenBarFixtures['channels-root']!
  publishScreenBar('shell', 'shell-owner', { bar, handlers: {}, onBack: null })
  const request = nativeScreenBarMenuRequest('shell', null, ['alerts', 'recents'])!
  assert.deepEqual(nativeScreenBarMenuItems(request)?.map((item) => item.id), ['alerts', 'recents'])
  assert.equal(nativeScreenBarMenuRequest('shell', null, ['account']), null)
  resetScreenBars()
})
