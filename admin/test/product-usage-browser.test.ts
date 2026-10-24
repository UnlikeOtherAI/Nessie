import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBrowserProductUsage, readUsagePlatform, usageStorageKey } from '../src/lib/product-usage-browser'
import { USAGE_ENDPOINTS } from '../src/lib/product-usage'

test('platform comes from the hosting shell and never infers a mobile browser from its user agent', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const cases = [
    [{ navigator: { userAgent: 'iPhone Android' } }, 'web'],
    [{ ReactNativeWebView: {}, __nessieNativeShell: { platform: 'ios' } }, 'ios'],
    [{ ReactNativeWebView: {}, __nessieNativeShell: { platform: 'android' } }, 'android'],
    [{ ReactNativeWebView: {} }, null],
    [{ __nessieDesktopPlatform: 'windows' }, 'windows'],
    [{ __nessieDesktopPlatform: 'macos' }, 'macos'],
    [{ __nessieDesktopPlatform: 'linux' }, 'linux'],
    [{ __TAURI__: {} }, null],
  ] as const
  try {
    for (const [window, expected] of cases) {
      Object.defineProperty(globalThis, 'window', { value: window, configurable: true })
      assert.equal(readUsagePlatform(), expected)
    }
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'window', descriptor)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('browser transport omits credentials and referrers, refuses redirects, and separates QA choice', async () => {
  const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const originalFetch = globalThis.fetch
  const values = new Map<string, string>()
  let request: RequestInit | undefined
  let target = ''
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } })
  globalThis.fetch = async (url, options) => {
    target = String(url); request = options; return new Response(null, { status: 204 })
  }
  const usage = createBrowserProductUsage(USAGE_ENDPOINTS[1], 'android')
  try {
    usage.restore(); await usage.flush(); assert.equal(target, '')
    usage.setConsent(true); usage.begin('task_create')(true); await usage.flush()
    assert.equal(target, USAGE_ENDPOINTS[1]); assert.equal(request?.credentials, 'omit')
    assert.equal(request?.referrerPolicy, 'no-referrer'); assert.equal(request?.redirect, 'error')
    assert.equal(request?.cache, 'no-store')
    assert.deepEqual(request?.headers, { 'Content-Type': 'application/json' })
    assert.equal(JSON.parse(String(request?.body)).platform, 'android')
    assert.ok(values.has(usageStorageKey(USAGE_ENDPOINTS[1])))
    assert.equal(values.has(usageStorageKey(USAGE_ENDPOINTS[0])), false)
  } finally {
    usage.dispose(); globalThis.fetch = originalFetch
    if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})
