import { beforeEach as beforeTransportTest } from 'node:test'
import { mockPinnedFetch } from '../../runtime/test/mock-pinned-fetch.js'

beforeTransportTest(mockPinnedFetch)

import assert from 'node:assert/strict'
import dns from 'node:dns/promises'
import { syncBuiltinESMExports } from 'node:module'
import { test } from 'node:test'
import { createGrokDeviceFlow, requireSubscriptionAdapter } from '../src/index.js'
import { XAI_OAUTH_CLIENT_ID, XAI_OAUTH_SCOPES } from '../src/device-auth.js'

test('Grok device consent, polling and rotating refresh use the xAI OAuth contract', async (t) => {
  t.mock.method(dns, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }])
  syncBuiltinESMExports()
  const calls: Array<{ url: string; body: URLSearchParams }> = []
  const replies = [
    { device_authorization_endpoint: 'https://auth.x.ai/oauth2/device/code',
      token_endpoint: 'https://auth.x.ai/oauth2/token' },
    { device_code: 'private-device-code', user_code: 'ABCD',
      verification_uri: 'https://accounts.x.ai/device', interval: 5, expires_in: 900 },
    { error: 'authorization_pending' },
    { error: 'slow_down' },
    { access_token: 'access', refresh_token: 'refresh', expires_in: 3600 },
    { access_token: 'new-access', refresh_token: 'rotated-refresh', expires_in: 3600 },
  ]
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    calls.push({ url: String(url), body: new URLSearchParams(String(init.body ?? '')) })
    const body = replies.shift()
    return new Response(JSON.stringify(body), { status: body && 'error' in body ? 400 : 200 })
  })
  try {
    const flow = createGrokDeviceFlow()
    const start = await flow.start()
    assert.equal(start.verificationUri, 'https://accounts.x.ai/device')
    assert.equal(start.userCode, 'ABCD')
    assert.deepEqual(await flow.poll(start.pollState), { status: 'pending', intervalMs: 5000 })
    assert.deepEqual(await flow.poll(start.pollState), { status: 'pending', intervalMs: 10000 })
    const ready = await flow.poll(start.pollState)
    assert.equal(ready.status, 'ready')
    if (ready.status !== 'ready') throw new Error('Expected approved grant')
    const refreshed = await requireSubscriptionAdapter('grok').refresh!(ready.bundle)
    assert.equal(refreshed.accessToken, 'new-access')
    assert.equal(refreshed.refreshToken, 'rotated-refresh')
    assert.deepEqual(calls.map((call) => call.url), [
      'https://auth.x.ai/.well-known/openid-configuration',
      'https://auth.x.ai/oauth2/device/code',
      ...Array<string>(4).fill('https://auth.x.ai/oauth2/token'),
    ])
    assert.equal(calls[1]?.body.get('client_id'), XAI_OAUTH_CLIENT_ID)
    assert.equal(calls[1]?.body.get('scope'), XAI_OAUTH_SCOPES)
    assert.equal(calls[2]?.body.get('device_code'), 'private-device-code')
    assert.equal(calls[5]?.body.get('grant_type'), 'refresh_token')
    assert.equal(calls[5]?.body.get('refresh_token'), 'refresh')
  } finally {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
})
