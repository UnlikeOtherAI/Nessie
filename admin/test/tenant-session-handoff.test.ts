import assert from 'node:assert/strict'
import test from 'node:test'
import { tenantHandoffUrl, readTenantHandoff, readIncomingTenantSession,
  prepareTenantDocumentNavigation, redeemLandingEntry, redeemTenantHandoff, renewTenantHandoff } from '../src/lib/tenant-session-handoff.js'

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

test('a landing selector is removed while its exact tenant target remains in the return query', () => {
  const target = 'https://acme.nessie.works/design/channels/one?thread=two#message-three'
  const path = `/login?return=${encodeURIComponent(target)}`
  assert.deepEqual(readIncomingTenantSession(`https://nessie.works${path}#nessie-entry=opaque-selector`), {
    kind: 'landing-entry', selector: 'opaque-selector', target, cleanPath: path,
  })
  assert.deepEqual(readIncomingTenantSession(tenantHandoffUrl(target, 'proof')), {
    kind: 'handoff', proof: 'proof', cleanPath: '/design/channels/one?thread=two#message-three',
  })
})

test('malformed explicit entries remain explicit refusals instead of ordinary account restoration', async (t) => {
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => { requests += 1; throw new Error('Must not request') })
  for (const suffix of [
    '/login#nessie-entry=selector',
    '/login?return=http%3A%2F%2Facme.nessie.works%2Fdesign#nessie-entry=selector',
    '/login?return=javascript%3Aalert(1)#nessie-entry=selector',
    '/login?return=%2Fchannels#nessie-entry=selector',
    '/login?return=https%3A%2F%2Fuser%3Apassword%40nessie.works%2Fchannels#nessie-entry=selector',
    '/login?return=https%3A%2F%2Facme.nessie.works%2Fdesign#nessie-entry=one&nessie-entry=two',
    '/login?return=https%3A%2F%2Facme.nessie.works%2Fdesign#nessie-entry=one&nessie-handoff=two',
  ]) {
    const incoming = readIncomingTenantSession(`https://nessie.works${suffix}`)
    assert.ok(incoming?.kind === 'landing-entry')
    assert.ok(!incoming.cleanPath.includes('nessie-entry'))
    await assert.rejects(redeemLandingEntry(incoming.selector, incoming.target), { status: 400 })
  }
  assert.equal(requests, 0)
})

test('local HTTP and HTTPS entry preserve the exact same-origin target for signed server admission', async t => {
  const requests: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify({ data: { token: 'local-session', accountSlot: '0123456789abcdef', me: {} } }))
  })
  for (const [origin, target] of [
    ['http://localhost:5455', 'http://localhost:5455/channels'],
    ['https://nessie.works', 'https://nessie.works/channels'],
    ['https://nessie.works', 'https://NeSsIe.works:443/channels?tab=%2f#Part'],
  ]) {
    const incoming = readIncomingTenantSession(`${origin}/login?return=${encodeURIComponent(target)}#nessie-entry=selector`)
    assert.ok(incoming?.kind === 'landing-entry')
    assert.equal(incoming.target, target, 'do not normalize a value covered by the signature')
    await redeemLandingEntry(incoming.selector, incoming.target)
    assert.deepEqual(requests.at(-1), { landingEntry: 'selector', landingTarget: target })
  }
  assert.equal(requests.length, 3)
})


test('a renewal body resolved after cancellation cannot redirect', async t => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const navigations: string[] = []
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: {
    origin: 'https://acme.nessie.works', hostname: 'acme.nessie.works',
    assign: (href: string) => { navigations.push(href) },
  } } })
  let release!: (value: unknown) => void
  const body = new Promise(resolve => { release = resolve })
  let started!: () => void
  const reading = new Promise<void>(resolve => { started = resolve })
  const controller = new AbortController()
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    assert.equal(init?.signal, controller.signal)
    const response = new Response()
    response.json = () => { started(); return body }
    return response
  })
  try {
    const renewal = renewTenantHandoff('/design/channels', controller.signal)
    const cancelled = assert.rejects(renewal, { name: 'AbortError' })
    await reading
    controller.abort()
    release({ data: { signInOrigin: 'https://nessie.works' } })
    await cancelled
    assert.deepEqual(navigations, [])
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
