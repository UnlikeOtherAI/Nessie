import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createNativeTabNavigationState,
  getNativePhoneBottomChromeClearance,
  getNativePhoneHeaderHeight,
  getNativeWebviewFrameInsets,
  isAuthGateRoute,
  isFullScreenTaskRoute,
  NATIVE_PHONE_LANDSCAPE_HORIZONTAL_GUTTER,
  shouldShowNativeScreenBar,
  shouldShowNativePhoneCreationControl,
} from './native-shell-layout'
import { getIphoneTabBarHostHeight, IPHONE_TAB_BAR_HEIGHT } from './iphone-tab-bar'

test('the iPhone native frame keeps page content beneath the translucent tab bar', () => {
  assert.deepEqual(getNativeWebviewFrameInsets({
    ipadChromeTop: 0,
    isIpad: false,
    nativePhoneHeaderHeight: getNativePhoneHeaderHeight(false),
    platform: 'ios',
    safeArea: { top: 59, bottom: 34 },
    showNativeScreenBar: false,
    showTabBar: true,
  }), { top: 59, bottom: 0 })
  assert.equal(getIphoneTabBarHostHeight(34), IPHONE_TAB_BAR_HEIGHT + 34)
  assert.equal(getIphoneTabBarHostHeight(-2), IPHONE_TAB_BAR_HEIGHT)
})

test('full-screen iPhone tasks keep the status inset while leaving the home indicator to the web surface', () => {
  assert.deepEqual(getNativeWebviewFrameInsets({
    ipadChromeTop: 0,
    isIpad: false,
    nativePhoneHeaderHeight: getNativePhoneHeaderHeight(false),
    platform: 'ios',
    safeArea: { top: 59, bottom: 34 },
    showNativeScreenBar: false,
    showTabBar: false,
  }), { top: 59, bottom: 0 })
})

// The Android frame reaches the bottom of the window: the dock floats over it
// and the page is told separately what to keep clear
// (`androidDockContentClearance`), so a full-height column ends at the
// screen's own floor rather than above a reserved band.
test('iPad and Android retain their respective native-frame geometry', () => {
  assert.deepEqual(getNativeWebviewFrameInsets({
    ipadChromeTop: 24,
    isIpad: true,
    nativePhoneHeaderHeight: getNativePhoneHeaderHeight(false),
    platform: 'ios',
    safeArea: { top: 24, bottom: 20 },
    showNativeScreenBar: false,
    showTabBar: true,
  }), { top: 78, bottom: 0 })
  assert.deepEqual(getNativeWebviewFrameInsets({
    ipadChromeTop: 0,
    isIpad: false,
    nativePhoneHeaderHeight: getNativePhoneHeaderHeight(false),
    platform: 'android',
    safeArea: { top: 32, bottom: 28 },
    showNativeScreenBar: false,
    showTabBar: true,
  }), { top: 32, bottom: 0 })
})

test('every native phone tab root reserves the team header on iPhone and Android', () => {
  assert.deepEqual(getNativeWebviewFrameInsets({
    ipadChromeTop: 59,
    isIpad: false,
    nativePhoneHeaderHeight: getNativePhoneHeaderHeight(false),
    platform: 'ios',
    safeArea: { top: 59, bottom: 34 },
    showNativeScreenBar: true,
    showTabBar: true,
  }), { top: 123, bottom: 0 })
  assert.deepEqual(getNativeWebviewFrameInsets({
    ipadChromeTop: 0,
    isIpad: false,
    nativePhoneHeaderHeight: getNativePhoneHeaderHeight(false),
    platform: 'android',
    safeArea: { top: 32, bottom: 28 },
    showNativeScreenBar: true,
    showTabBar: true,
  }), { top: 96, bottom: 0 })
  assert.equal(getNativePhoneBottomChromeClearance('ios', false), 49)
  assert.equal(getNativePhoneBottomChromeClearance('android', false), 78)
  // Sideways the dock is shorter and lower, and the control that floats above
  // it comes down with it rather than hovering over the pill's old top edge.
  assert.equal(getNativePhoneBottomChromeClearance('android', true), 52)
  // The iPhone's bar is one height in both orientations.
  assert.equal(getNativePhoneBottomChromeClearance('ios', true), 49)
})

test('the native tab state keeps attention badges scoped to their owning tab', () => {
  const state = createNativeTabNavigationState(0, {
    channels: 3,
    comms: 4,
    projects: 2,
    knowledge: 0,
  })
  assert.equal(state.routes.find((route) => route.key === 'channels')?.badge, '3')
  assert.equal(state.routes.find((route) => route.key === 'comms')?.badge, '4')
  assert.equal(state.routes.find((route) => route.key === 'projects')?.badge, '2')
  assert.equal(state.routes.find((route) => route.key === 'knowledge')?.badge, undefined)
  // A section the caller omits (admin, search here) defaults to no badge.
  assert.equal(state.routes.find((route) => route.key === 'admin')?.badge, undefined)
  assert.equal(state.routes.find((route) => route.key === 'search')?.badge, undefined)
  assert.equal(isAuthGateRoute('/login'), true)
  assert.equal(isAuthGateRoute('/channels'), false)
})

test('a prepared message takes the whole phone and leaves a tablet its navigation', () => {
  for (const path of ['/comms/outbox/a0000000-0000-4000-8000-000000000001', '/comms/outbox/id?view=to_review']) {
    assert.equal(isFullScreenTaskRoute(path, false), true, path)
    assert.equal(isFullScreenTaskRoute(path, true), false, path)
  }
  for (const path of ['/comms/outbox', '/comms/outbox/', '/comms/outbox?view=sent', '/comms/inbox/id', '/channels']) {
    assert.equal(isFullScreenTaskRoute(path, false), false, path)
  }
  assert.equal(isFullScreenTaskRoute('/channels/new', false), true)
  assert.equal(isFullScreenTaskRoute('/channels/new', true), true)
})

test('every native phone keeps its band through roots, detail, nested stages and compose', () => {
  for (const platform of ['ios', 'android']) {
    const tops = [true, false].map((showTabBar) => getNativeWebviewFrameInsets({
      ipadChromeTop: 0, isIpad: false, nativePhoneHeaderHeight: getNativePhoneHeaderHeight(false),
      platform, safeArea: { top: 32, bottom: 24 },
      showNativeScreenBar: shouldShowNativeScreenBar({ isIpad: false, pastAuthGate: true }), showTabBar,
    }).top)
    assert.deepEqual(tops, [96, 96], platform)
  }
  assert.equal(shouldShowNativeScreenBar({ isIpad: false, pastAuthGate: false }), false)
  assert.equal(shouldShowNativeScreenBar({ isIpad: true, pastAuthGate: true }), false)
})

test('split landscape uses its compact band without changing unsafe-edge ownership', () => {
  assert.equal(getNativePhoneHeaderHeight(true), 46)
  assert.equal(NATIVE_PHONE_LANDSCAPE_HORIZONTAL_GUTTER, 32)
  assert.deepEqual(getNativeWebviewFrameInsets({
    ipadChromeTop: 0, isIpad: false, nativePhoneHeaderHeight: getNativePhoneHeaderHeight(true),
    platform: 'ios', safeArea: { top: 0, bottom: 21 }, showNativeScreenBar: true, showTabBar: true,
  }), { top: 46, bottom: 0 })
})

test('floating creation stays on the visible Channels root rather than a stage over that pathname', () => {
  const root = { bandShowing: true, isTabRoot: true, leading: { kind: 'team' as const, label: 'Team' },
    nativeChannelsRoot: null, section: 'channels' as const, showTabBar: true, split: false, suspended: false }
  assert.equal(shouldShowNativePhoneCreationControl(root), true)
  assert.equal(shouldShowNativePhoneCreationControl({ ...root, leading: null }), false)
  assert.equal(shouldShowNativePhoneCreationControl({ ...root, leading: { kind: 'back', label: 'Channels' } }), false)
  assert.equal(shouldShowNativePhoneCreationControl({ ...root, suspended: true }), false)
  assert.equal(shouldShowNativePhoneCreationControl({ ...root, split: true }), false)
  assert.equal(shouldShowNativePhoneCreationControl({ ...root, showTabBar: false }), false)
  assert.equal(shouldShowNativePhoneCreationControl({ ...root, section: 'projects' }), false)
})

test('native Channels owns creation visibility independently of the web screen bar', () => {
  const nativeRoot = { bandShowing: false, isTabRoot: false, leading: null, nativeChannelsRoot: true,
    section: 'projects' as const, showTabBar: true, split: true, suspended: false }
  assert.equal(shouldShowNativePhoneCreationControl(nativeRoot), true)
  assert.equal(shouldShowNativePhoneCreationControl({ ...nativeRoot, suspended: true }), false)
  assert.equal(shouldShowNativePhoneCreationControl({ ...nativeRoot, showTabBar: false }), false)

  const backgroundWebRoot = { ...nativeRoot, bandShowing: true, isTabRoot: true,
    leading: { kind: 'team' as const, label: 'Team' }, section: 'channels' as const, split: false }
  assert.equal(shouldShowNativePhoneCreationControl({ ...backgroundWebRoot, nativeChannelsRoot: null }), true)
  assert.equal(shouldShowNativePhoneCreationControl({ ...backgroundWebRoot, nativeChannelsRoot: false }), false)
})
