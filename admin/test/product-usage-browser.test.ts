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
    setItem: (key: string, value: string) => { values.set(key, value) },
  } })
  globalThis.fetch = async (url, options) => {
    target = String(url); request = options; return new Response(null, { status: 204 })
  }
  const usage = createBrowserProductUsage(USAGE_ENDPOINTS[1], 'android')
  try {
    usage.restore()
    assert.equal(usage.getSnapshot().saveError, false)
    await usage.flush()
    assert.equal(target, USAGE_ENDPOINTS[1])
    usage.begin('task_create')(true); await usage.flush()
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

test('switching teams does not restore On after a failed Off save, and a retry persists across teams', async () => {
  const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const originalFetch = globalThis.fetch
  const values = new Map<string, string>()
  let refuse = false
  let sent = 0
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (refuse) throw new Error('Storage full')
      values.set(key, value)
    },
  } })
  globalThis.fetch = async () => { sent++; return new Response(null, { status: 204 }) }
  const enter = () => {
    const usage = createBrowserProductUsage(USAGE_ENDPOINTS[0], 'web')
    usage.restore()
    return usage
  }
  try {
    const first = enter()
    const key = usageStorageKey(USAGE_ENDPOINTS[0])
    const savedOn = values.get(key)
    assert.equal(first.getSnapshot().enabled, true)
    refuse = true
    first.setConsent(false)
    assert.equal(first.getSnapshot().saveError, true)
    assert.equal(values.get(key), savedOn)
    first.dispose()
    refuse = false
    const next = enter()
    assert.equal(next.getSnapshot().enabled, false)
    assert.equal(next.getSnapshot().saveError, true)
    next.openArea('comms')
    await next.flush()
    assert.equal(sent, 0)
    const qa = createBrowserProductUsage(USAGE_ENDPOINTS[1], 'web')
    qa.restore()
    assert.equal(qa.getSnapshot().enabled, true)
    qa.dispose()
    next.setConsent(false)
    assert.equal(next.getSnapshot().saveError, false)
    assert.deepEqual(JSON.parse(values.get(key) ?? '{}'), { version: 1, enabled: false, day: '' })
    next.dispose()
    const back = enter()
    assert.equal(back.getSnapshot().enabled, false)
    assert.equal(back.getSnapshot().saveError, false)
    back.dispose()
  } finally {
    globalThis.fetch = originalFetch
    if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})
