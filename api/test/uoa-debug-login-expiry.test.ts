import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import { mockPinnedFetch } from '../../packages/runtime/test/mock-pinned-fetch.js'
import { issueUoaDebugLogin, redeemUoaDebugLogin } from '../src/services/uoa-debug-login.js'
import { completeSessionClaims, jwtForClaims, uoaEnv, withUoaEnv } from './uoa-auth.fixture.js'

beforeEach(mockPinnedFetch)

test('login grant expiry honors the shorter source proof deadline', async (t) => {
  await withUoaEnv(async () => {
    let expiresIn: unknown = 237
    t.mock.method(globalThis, 'fetch', async (input: URL) => {
      assert.equal(new URL(String(input)).pathname, '/auth/debug-login/issue')
      return new Response(JSON.stringify({ token: 'a'.repeat(43), expires_in: expiresIn }))
    })
    const issue = () => issueUoaDebugLogin({ configUrl: uoaEnv.UOA_CONFIG_URL, refreshToken: 'source' })
    assert.deepEqual(await issue(), { token: 'a'.repeat(43), expiresIn: 237 })
    expiresIn = 1800
    assert.equal((await issue()).expiresIn, 1800)
    for (expiresIn of [0, -1, 1801, 1.5, '1800', null]) {
      await assert.rejects(issue, /invalid login code/)
    }
  })
})

test('frame redemption preserves the grant config and refuses foreign configuration before transport', async (t) => {
  await withUoaEnv(async () => {
    let expectedConfig = uoaEnv.UOA_CONFIG_URL
    let calls = 0
    t.mock.method(globalThis, 'fetch', async (input: URL) => {
      calls += 1
      const url = new URL(String(input))
      assert.equal(url.pathname, '/auth/debug-login/redeem')
      // UOA binds grants to the issuing configuration; an organisation parameter is not cosmetic.
      if (url.searchParams.get('config_url') !== expectedConfig) return new Response('{}', { status: 401 })
      return new Response(JSON.stringify({ access_token: jwtForClaims(completeSessionClaims),
        refresh_token: 'independent-family', token_type: 'Bearer', expires_in: 600,
        refresh_token_expires_in: 1800 }))
    })
    assert.equal((await redeemUoaDebugLogin('a'.repeat(43))).configUrl, expectedConfig)
    for (const suffix of ['?organizationId=org-active', '?organizationId=org-active&theme=nessie']) {
      expectedConfig = uoaEnv.UOA_CONFIG_URL + suffix
      if (suffix === '?organizationId=org-active') {
        await assert.rejects(redeemUoaDebugLogin('b'.repeat(43)), /expired, was renewed, or was already used/)
      }
      const exchange = await redeemUoaDebugLogin('b'.repeat(43), expectedConfig)
      assert.equal(exchange.configUrl, expectedConfig, 'Renewal must retain the same verified configuration')
      assert.equal(exchange.identity.externalSubject, completeSessionClaims.sub)
    }
    assert.equal(calls, 4)
    for (const invalid of ['https://foreign.test/config', uoaEnv.UOA_CONFIG_URL + '?unexpected=1',
      uoaEnv.UOA_CONFIG_URL + '?organizationId=one&organizationId=two']) {
      await assert.rejects(redeemUoaDebugLogin('c'.repeat(43), invalid), /invalid config URL/)
    }
    assert.equal(calls, 4, 'Invalid configuration must never reach the upstream service')
  })
})
