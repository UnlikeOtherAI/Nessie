import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createDeepTestIdentityServiceFromEnv,
  DeepTestIdentityError,
} from '../src/deeptest-identity.js'
import { claimsOf, env as signerEnv, verifyNessieSignature } from './deepsignal-mcp-identity-fixture.js'

const appKey = `dtk_${'d'.repeat(32)}`
const NOW_MS = 2_000_000_000_000
const NOW_SECONDS = NOW_MS / 1000

const env = (overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv =>
  signerEnv({
    DEEPSIGNAL_MCP_APP_KEY: undefined,
    DEEPTEST_APP_KEY: appKey,
    NESSIE_DEEPTEST_API_URL: 'https://api.deeptest.live',
    ...overrides,
  })

const delegation = (jti: string, tv = 3): string => {
  const payload = Buffer.from(
    JSON.stringify({ jti, tv, iat: NOW_SECONDS, exp: NOW_SECONDS + 300 }),
  ).toString('base64url')
  return `header.${payload}.signature`
}

test('missing DeepTest env returns null rather than failing startup', () => {
  assert.equal(createDeepTestIdentityServiceFromEnv(env({ DEEPTEST_APP_KEY: undefined })), null)
  assert.equal(createDeepTestIdentityServiceFromEnv(env({ NESSIE_DEEPTEST_API_URL: undefined })), null)
  assert.equal(createDeepTestIdentityServiceFromEnv(env({ UOA_CLIENT_SECRET: undefined })), null)
})

test('malformed DeepTest app key fails closed', () => {
  assert.throws(
    () => createDeepTestIdentityServiceFromEnv(env({ DEEPTEST_APP_KEY: 'bad_key' })),
    (error: unknown) => error instanceof DeepTestIdentityError && error.code === 'DEEPTEST_APP_KEY_INVALID',
  )
})

test('DeepTest human request headers mint three proofs bound to delegation jti', async () => {
  let exchanges = 0
  const service = createDeepTestIdentityServiceFromEnv(env(), {
    now: () => NOW_MS,
    fetchImpl: async () => {
      exchanges += 1
      return new Response(
        JSON.stringify({ access_token: delegation(`dt-del-${exchanges}`), expires_in: 300 }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    },
  })
  assert.ok(service)
  const headers = await service.humanRequestHeaders({
    identity: { subject: 'uoa-user-1', tokenVersion: 3 },
    team: { externalOrgId: 'uoa-org-1', externalTeamId: 'uoa-team-1' },
    audience: 'https://api.deeptest.live',
    requestId: 'req-42',
  })

  assert.equal(headers.Authorization, `Bearer ${appKey}`)
  assert.ok(headers['X-UOA-Delegation'])
  assert.ok(headers['X-Nessie-Context'])
  verifyNessieSignature(headers['X-Nessie-Context']!)
  const ctxClaims = claimsOf(headers['X-Nessie-Context']!)
  assert.equal(ctxClaims.sub, 'uoa-user-1')
  assert.equal(ctxClaims.actor, 'human')
  assert.equal(ctxClaims.aud, 'https://api.deeptest.live')
  assert.equal(ctxClaims.delegation_jti, 'dt-del-1')
  assert.equal(ctxClaims.requestId, 'req-42')
  assert.equal(exchanges, 1)
})
