import assert from 'node:assert/strict'
import test from 'node:test'
import { tenantHandoffUrl, readTenantHandoff, prepareTenantDocumentNavigation, redeemTenantHandoff } from '../src/lib/tenant-session-handoff.js'

test('the proof travels only in the fragment and original route/query/anchor survive cleanup', () => {
  const target = 'https://design.acme.nessie.works/channels/one?thread=two#message-three'
  const href = tenantHandoffUrl(target, 'synthetic-proof')
  const issued = new URL(href)
  assert.equal(issued.search, '?thread=two')
  assert.equal(new URLSearchParams(issued.hash.slice(1)).get('nessie-handoff'), 'synthetic-proof')
  assert.deepEqual(readTenantHandoff(href), {
    proof: 'synthetic-proof', cleanPath: '/channels/one?thread=two#message-three',
  })
  assert.equal(readTenantHandoff(target), null)
})

test('native shells preserve their established session navigation without a browser-cookie mint', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  try {
    for (const marker of [{ __TAURI_INTERNALS__: {} }, { ReactNativeWebView: { postMessage: () => undefined } }]) {
      Object.defineProperty(globalThis, 'window', { configurable: true,
        value: { ...marker, location: { origin: 'https://app.nessie.works' } } })
      const href = 'https://design.acme.nessie.works/channels'
      assert.equal(await prepareTenantDocumentNavigation(href, 'synthetic-native-session'), href)
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})


test('handoff redemption preserves the server cooldown for restoration', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('{}', {
    status: 429, headers: { 'retry-after': '137' },
  }))
  await assert.rejects(redeemTenantHandoff('synthetic-proof'), { status: 429, retryAfterSeconds: 137 })
})
