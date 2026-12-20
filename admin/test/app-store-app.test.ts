import assert from 'node:assert/strict'
import test from 'node:test'

import { isAppStoreApp } from '../src/lib/app-store-app.js'
import { installTestGlobals } from './support/install-test-globals'

// Installed through the shared helper: it defines `window` writable and puts back
// exactly what was there, so no later file in the same test process inherits a
// read-only `window` it cannot assign.
const inShell = (globals: Record<string, unknown>, check: () => void) => {
  const restore = installTestGlobals({ window: globals })
  try {
    check()
  } finally {
    restore()
  }
}

const reactNative = { postMessage: () => undefined }

test('the iOS app and the Mac App Store build are App Store apps', () => {
  inShell({ ReactNativeWebView: reactNative, __nessieNativeShell: { platform: 'ios', formFactor: 'ipad' } },
    () => assert.equal(isAppStoreApp(), true))
  inShell({ __nessieAppStore: true, __nessieDesktopPlatform: 'macos', __nessieDirectUpdater: false },
    () => assert.equal(isAppStoreApp(), true))
})

test('the web, the Developer ID desktop app and Android keep their purchases', () => {
  assert.equal(isAppStoreApp(), false)
  inShell({}, () => assert.equal(isAppStoreApp(), false))
  inShell({ __nessieAppStore: false, __nessieDesktopPlatform: 'macos', __nessieDirectUpdater: true },
    () => assert.equal(isAppStoreApp(), false))
  // An older Mac shell that published no marker is a direct build, not a guess at the store.
  inShell({ __nessieDesktopPlatform: 'macos', __nessieDirectUpdater: false },
    () => assert.equal(isAppStoreApp(), false))
  inShell({ ReactNativeWebView: reactNative, __nessieNativeShell: { platform: 'android' } },
    () => assert.equal(isAppStoreApp(), false))
  // A page that merely claims to be iOS without the native bridge is a browser.
  inShell({ __nessieNativeShell: { platform: 'ios' } }, () => assert.equal(isAppStoreApp(), false))
})
