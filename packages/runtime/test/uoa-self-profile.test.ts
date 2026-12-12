import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { readCurrentUoaSelfProfile } from '../src/uoa-self-profile.js'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from '../src/uoa-org-request.js'

const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const identity = { subject: 'self', organizationId: 'org', teamId: 'team', tokenVersion: 1,
  assuranceCredentialId: randomUUID() }
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }
const profile = { subject: 'self', display_name: 'Žaneta', email: 'self@example.test', avatar_image_url: null }
const deps = (self_identity: unknown, orgId = 'org') => ({ settings,
  assuranceResolver: async () => 'confidential-original-reference', resolveHost: async () => ['93.184.216.34'],
  fetchImpl: async () => new Response(JSON.stringify({ self_identity, org: { org_id: orgId } }), { status: 200 }),
})

test('self profile uses only canonical exact-subject data and preserves unknown fields as null', async () => {
  assert.deepEqual(await readCurrentUoaSelfProfile(identity, deps(profile)), {
    email: profile.email, displayName: profile.display_name, avatarUrl: undefined,
  })
  assert.deepEqual(await readCurrentUoaSelfProfile(identity,
    deps({ ...profile, display_name: null, email: null })), {
    email: null, displayName: null, avatarUrl: undefined,
  })
})

test('self profile refuses foreign subject/org, malformed fields and missing proof', async () => {
  await assert.rejects(readCurrentUoaSelfProfile(identity, deps({ ...profile, subject: 'other' })),
    UoaOrgRequestRejectedError)
  await assert.rejects(readCurrentUoaSelfProfile(identity, deps(profile, 'other-org')), UoaOrgRequestRejectedError)
  await assert.rejects(readCurrentUoaSelfProfile(identity, deps({ ...profile, email: 'malformed' })),
    UoaOrgRequestUnavailableError)
  await assert.rejects(readCurrentUoaSelfProfile({ ...identity, tokenVersion: null }, deps(profile)),
    UoaOrgRequestRejectedError)
  await assert.rejects(readCurrentUoaSelfProfile({ ...identity, assuranceCredentialId: undefined }, deps(profile)),
    UoaOrgRequestRejectedError)
})
