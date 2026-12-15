import assert from 'node:assert/strict'
import test from 'node:test'
import { createECDH, generateKeyPairSync } from 'node:crypto'
import { initNodeErrorReporting, resetNodeErrorReportingForTest } from '@nessie/error-reporting/node'
import { WebPushClient, type WebPushFetch } from '../src/webpush.js'
import type { WebPushCredentials, WebPushTarget } from '../src/types.js'

const vapidCreds = (): WebPushCredentials => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const pubJwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string }
  const privJwk = privateKey.export({ format: 'jwk' }) as { d: string }
  const pub = Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(pubJwk.x, 'base64url'),
    Buffer.from(pubJwk.y, 'base64url'),
  ])
  return {
    publicKey: pub.toString('base64url'),
    privateKey: Buffer.from(privJwk.d, 'base64url').toString('base64url'),
    subject: 'mailto:ops@example.com',
  }
}

const target = (): WebPushTarget => {
  const ecdh = createECDH('prime256v1')
  const p256dh = ecdh.generateKeys()
  return {
    endpoint: 'https://fcm.googleapis.com/wp/abc123',
    p256dh: p256dh.toString('base64url'),
    auth: Buffer.from('0123456789abcdef').toString('base64url'),
  }
}

interface Call {
  url: string
  init: { method: string; headers: Record<string, string>; body: Buffer }
}

const scriptedFetch = (status: number, bodyText = ''): { fetch: WebPushFetch; calls: Call[] } => {
  const calls: Call[] = []
  const fetch: WebPushFetch = (url, init) => {
    calls.push({ url, init })
    return Promise.resolve({ status, text: () => Promise.resolve(bodyText) })
  }
  return { fetch, calls }
}

test('201 Created → ok', async () => {
  const { fetch } = scriptedFetch(201)
  const result = await new WebPushClient(vapidCreds(), fetch).send(target(), { title: 'T', body: 'B' })
  assert.deepEqual(result, { ok: true, status: 201, deadToken: false })
})

test('410 Gone → not ok, deadToken true', async () => {
  const { fetch } = scriptedFetch(410, 'gone')
  const result = await new WebPushClient(vapidCreds(), fetch).send(target(), { title: 'T', body: 'B' })
  assert.equal(result.ok, false)
  assert.equal(result.status, 410)
  assert.equal(result.deadToken, true)
})

test('404 Not Found → deadToken true', async () => {
  const { fetch } = scriptedFetch(404)
  const result = await new WebPushClient(vapidCreds(), fetch).send(target(), { title: 'T', body: 'B' })
  assert.equal(result.deadToken, true)
})

test('429 Too Many Requests → not ok but NOT a dead token', async () => {
  const { fetch } = scriptedFetch(429, 'slow down')
  const result = await new WebPushClient(vapidCreds(), fetch).send(target(), { title: 'T', body: 'B' })
  assert.equal(result.ok, false)
  assert.equal(result.deadToken, false)
  assert.equal(result.error, 'rate_limited')
})

test('request carries VAPID auth, aes128gcm encoding, TTL and a binary body', async () => {
  const { fetch, calls } = scriptedFetch(201)
  const tgt = target()
  await new WebPushClient(vapidCreds(), fetch).send(tgt, { title: 'Hi', body: 'There' }, { ttlSeconds: 600 })

  assert.equal(calls.length, 1)
  const call = calls[0]
  assert.ok(call)
  const { url, init } = call
  assert.equal(url, tgt.endpoint)
  assert.equal(init.method, 'POST')
  assert.match(init.headers.authorization ?? '', /^vapid t=.+, k=.+$/)
  assert.equal(init.headers['content-encoding'], 'aes128gcm')
  assert.equal(init.headers['content-type'], 'application/octet-stream')
  assert.equal(init.headers.ttl, '600')
  assert.ok(Buffer.isBuffer(init.body))
  assert.ok(init.body.length > 86, 'body has header + ephemeral key + ciphertext')
})

test('network error → status 0, not a dead token', async () => {
  const fetch: WebPushFetch = () => Promise.reject(new Error('ECONNRESET'))
  const result = await new WebPushClient(vapidCreds(), fetch).send(target(), { title: 'T', body: 'B' })
  assert.equal(result.status, 0)
  assert.equal(result.deadToken, false)
  assert.equal(result.error, 'transport_failed')
})

test('constructing with an invalid subject throws early', () => {
  assert.throws(() => new WebPushClient({ ...vapidCreds(), subject: 'nope' }), /^Error: vapid_configuration_invalid$/)
})

test('reports VAPID and sustained outages using controlled codes and keeps target refusals quiet', async (t) => {
  resetNodeErrorReportingForTest()
  t.after(resetNodeErrorReportingForTest)
  const faults: unknown[] = []
  initNodeErrorReporting({
    dsn: undefined,
    component: 'push',
    surface: 'gateway',
    onEvent: (event) => faults.push(event.tags?.fault_code),
  })
  const creds = vapidCreds()
  const subscription = target()
  const payload = { title: 'T', body: 'B' }
  const send = (fetch: WebPushFetch) => new WebPushClient(creds, fetch).send(subscription, payload)
  await send(scriptedFetch(201).fetch)
  assert.throws(() => new WebPushClient({ ...creds, subject: 'private subject' }), /vapid_configuration_invalid/)
  const denied = Object.assign(new Error('private endpoint'), { name: 'UrlSafetyError' })
  assert.equal((await send(async () => { throw denied })).error, 'endpoint_refused')
  assert.equal((await send(scriptedFetch(410, 'private body').fetch)).error, 'subscription_expired')
  assert.equal((await send(scriptedFetch(503, 'private body').fetch)).error, 'provider_unavailable')
  assert.equal((await send(async () => { throw new Error('private connection string') })).error, 'transport_failed')
  assert.deepEqual(faults, ['credentials'])
  assert.equal((await send(scriptedFetch(502, 'private body').fetch)).error, 'provider_unavailable')
  assert.deepEqual(faults, ['credentials', 'provider_outage'])
  await send(scriptedFetch(201).fetch)
})

test('default transport refuses to follow redirects (a 307 is not replayed)', async () => {
  // The default fetch must dial with redirect: 'manual', so a push service
  // answering 307 never replays the credentialed POST at a cross-origin target.
  const calls: string[] = []
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(init?.redirect, 'manual')
    calls.push(String(input))
    return new Response(null, {
      status: 307,
      headers: { location: 'https://attacker.example.com/collect' },
    })
  }) as typeof globalThis.fetch
  try {
    const result = await new WebPushClient(vapidCreds()).send(target(), { title: 'T', body: 'B' })
    assert.equal(result.ok, false)
    assert.equal(result.status, 307, 'the raw 307 surfaces as a failed delivery')
    assert.deepEqual(calls, ['https://fcm.googleapis.com/wp/abc123'])
  } finally {
    globalThis.fetch = realFetch
  }
})
