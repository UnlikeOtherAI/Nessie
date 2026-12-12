import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'

import { refreshUoaSession, UoaSessionRefreshError } from '../src/services/uoa-session.js'

const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  format: 'pem', type: 'pkcs8',
})
Object.assign(process.env, {
  UOA_BASE_URL: 'https://uoa.test',
  UOA_CLIENT_SECRET: 'test-client-secret',
  UOA_CONFIG_JWT_KID: 'test-kid',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
  UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt',
  UOA_DOMAIN: 'nessie.test',
  UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
})

const input = {
  configUrl: 'https://nessie.test/uoa/config.jwt',
  expectedIdentity: { organizationId: 'org', subject: 'user', teamId: 'team', tokenVersion: 1 },
  refreshToken: 'synthetic-refresh-credential',
  resolveHost: async () => ['93.184.216.34'],
}

test('config discovery failures retain the renewal credential without retrying the 400', async () => {
  for (const body of [{ code: 'CONFIG_FETCH_FAILED' }, { error: 'An error occurred' }, null]) {
    let calls = 0
    await assert.rejects(refreshUoaSession({
      ...input,
      fetchImpl: async () => {
        calls += 1
        return new Response(JSON.stringify(body), { status: 400 })
      },
    }), (error: unknown) => error instanceof UoaSessionRefreshError && !error.definitive)
    assert.equal(calls, 1)
  }
})

test('explicit invalid refresh credentials and authentication refusals remain definitive', async () => {
  for (const [status, body] of [
    [400, { code: 'INVALID_REFRESH_TOKEN' }],
    [401, { code: 'INVALID_REFRESH_TOKEN' }],
    [401, { error: 'An error occurred' }],
    [403, { error: 'An error occurred' }],
  ] as const) {
    await assert.rejects(refreshUoaSession({
      ...input,
      fetchImpl: async () => new Response(JSON.stringify(body), { status }),
    }), (error: unknown) => error instanceof UoaSessionRefreshError && error.definitive)
  }
})
