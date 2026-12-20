import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import { validateUoaAssurance } from '../src/uoa-assurance-validation.js'

const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = {
  authBaseUrl: 'https://uoa.test',
  sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config',
  kid: 'test',
  clientSecret: 'fixture',
  privateKeyPem,
}
const identity = {
  subject: 'person-1',
  organizationId: 'external-org',
  teamId: 'external-team',
  tokenVersion: 3,
  assuranceCredentialId: 'proof-1',
}

const validateWithResponse = (status: number, body: Record<string, unknown> = {}) =>
  validateUoaAssurance(settings, identity, {
    resolveHost: async () => ['93.184.216.34'],
    assuranceResolver: async () => 'confidential-reference',
    fetchImpl: async () => new Response(JSON.stringify(body), { status }),
  })

test('validateUoaAssurance treats transient UOA rejections as unavailable rather than denied', async () => {
  for (const [status, body] of [
    [400, { code: 'CONFIG_FETCH_FAILED' }],
    [400, {}],
    [408, {}],
    [429, {}],
  ] as const) {
    assert.deepEqual(
      await validateWithResponse(status, body),
      { status: 'unavailable' },
      `${status} ${JSON.stringify(body)} must stay unavailable`,
    )
  }
})

test('validateUoaAssurance keeps explicit revocation and authentication refusals denied', async () => {
  assert.deepEqual(
    await validateWithResponse(401, { code: 'INVALID_TOKEN' }),
    { status: 'denied', interactionRequired: true },
  )
  assert.deepEqual(
    await validateWithResponse(403, { code: 'SUBJECT_REVOKED' }),
    { status: 'denied', interactionRequired: false },
  )
  assert.deepEqual(
    await validateWithResponse(403, { code: 'SSO_TEAM_REAUTH_REQUIRED' }),
    { status: 'denied', interactionRequired: true },
  )
  assert.deepEqual(
    await validateWithResponse(400, { code: 'SUBJECT_REVOKED' }),
    { status: 'denied', interactionRequired: false },
  )
})
