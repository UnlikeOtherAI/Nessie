import assert from 'node:assert/strict'
import test from 'node:test'

import {
  holdNativeChromeSuspended,
  holdNativeScreen,
  nativeMenuSuspended,
  nativeChromeSuspended,
  nativeChromeOverlayOwner,
  onlyWebLayersOpen,
  subscribeNativeChromeSuspended,
  webLayerOpen,
} from '../src/navigation/full-bleed-layers'

test('only the section menu survives a tablet detail and a covering sheet still withdraws it', () => {
  const before = nativeMenuSuspended()
  const detail = holdNativeScreen('detail')
  try {
    assert.equal(nativeChromeSuspended(), true)
    assert.equal(nativeMenuSuspended(), before)
    const sheet = holdNativeChromeSuspended()
    try {
      assert.equal(nativeMenuSuspended(), true)
    } finally {
      sheet()
    }
    assert.equal(nativeMenuSuspended(), before)
    assert.equal(nativeChromeSuspended(), true)
  } finally {
    detail()
  }
})

/**
 * The iPad shell draws its creation control over the list column the web
 * publishes, and native chrome cannot see a web overlay. Over a full-screen
 * browser the `+` was a button for a column that was no longer on screen.
 */
// The admin suite runs without test isolation, so these read the count's
// edges rather than assuming the module starts at zero.
test('a full-bleed layer suspends the native chrome, and releasing restores it', () => {
  const before = nativeChromeSuspended()
  const release = holdNativeChromeSuspended()
  assert.equal(nativeChromeSuspended(), true)
  release()
  assert.equal(nativeChromeSuspended(), before)
})

test('a screen the app drew suspends the chrome without being a layer of the page', () => {
  const before = webLayerOpen()
  const screen = holdNativeScreen('viewport')
  assert.equal(nativeChromeSuspended(), true)
  assert.equal(nativeMenuSuspended(), true)
  assert.equal(webLayerOpen(), before)
  const dialog = holdNativeChromeSuspended()
  assert.equal(webLayerOpen(), true)
  assert.equal(onlyWebLayersOpen(), false, 'the screen the app drew is up as well')
  screen()
  assert.equal(onlyWebLayersOpen(), true)
  dialog()
  assert.equal(webLayerOpen(), before)
  assert.equal(onlyWebLayersOpen(), before)
})

test('nested layers keep the chrome suspended until the last one goes', () => {
  const before = nativeChromeSuspended()
  const outer = holdNativeChromeSuspended()
  const inner = holdNativeChromeSuspended()
  inner()
  assert.equal(nativeChromeSuspended(), true, 'a dialog closing must not un-suspend its host')
  outer()
  assert.equal(nativeChromeSuspended(), before)
})

test('releasing twice does not drop somebody else’s layer', () => {
  const before = nativeChromeSuspended()
  const first = holdNativeChromeSuspended()
  first()
  first()
  const second = holdNativeChromeSuspended()
  assert.equal(nativeChromeSuspended(), true)
  second()
  assert.equal(nativeChromeSuspended(), before)
})

test('subscribers are told on both edges', () => {
  const seen: boolean[] = []
  const unsubscribe = subscribeNativeChromeSuspended((suspended) => seen.push(suspended))
  const release = holdNativeChromeSuspended()
  release()
  unsubscribe()
  holdNativeChromeSuspended()()
  assert.deepEqual(seen, [true, false], 'an unsubscribed listener must stop hearing')
})

test('Help ownership follows the exact covering overlay and restores its outer owner', () => {
  const before = nativeChromeOverlayOwner()
  const outer = holdNativeChromeSuspended()
  const owner = nativeChromeOverlayOwner()
  assert.notEqual(owner, before)
  const inner = holdNativeChromeSuspended()
  assert.notEqual(nativeChromeOverlayOwner(), owner, 'a newer modal cannot inherit the old Help request')
  inner()
  assert.equal(nativeChromeOverlayOwner(), owner)
  outer()
  assert.equal(nativeChromeOverlayOwner(), before)
  const replacement = holdNativeChromeSuspended()
  assert.notEqual(nativeChromeOverlayOwner(), owner, 'a later modal cannot revive old ownership')
  replacement()
})
