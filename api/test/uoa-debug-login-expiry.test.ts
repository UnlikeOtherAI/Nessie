import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import { mockPinnedFetch } from '../../packages/runtime/test/mock-pinned-fetch.js'
import { issueUoaDebugLogin } from '../src/services/uoa-debug-login.js'
import { uoaEnv, withUoaEnv } from './uoa-auth.fixture.js'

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
