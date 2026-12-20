import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import type { PinnedFetch } from '@nessie/runtime'

import { organizationLiveSummary } from '../src/services/organization-live-summary.js'

const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  format: 'pem', type: 'pkcs8' }).toString()
Object.assign(process.env, {
  UOA_BASE_URL: 'https://uoa.test',
  UOA_CLIENT_SECRET: 'test-client-secret',
  UOA_CONFIG_JWT_KID: 'test-kid',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'),
  UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt',
  UOA_DOMAIN: 'nessie.test',
  UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
})
const settings = { authBaseUrl: 'https://uoa.test', clientSecret: 'test-client-secret', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/uoa/config.jwt', kid: 'test-kid', privateKeyPem }
const identity = { subject: 'guest-sub', organizationId: 'upstream-org', teamId: 'upstream-team', tokenVersion: 2 }
const me = (orgRole: string, teamRole: string) => ({ ok: true, org: { org_id: identity.organizationId,
  org_role: orgRole, teams: [identity.teamId], team_roles: { [identity.teamId]: teamRole },
  team_directory: [{ orgId: identity.organizationId, teamId: identity.teamId, name: 'Live team',
    orgName: 'Live org', role: teamRole,
    ...(teamRole === 'guest' ? { guestInvitation: { inviteId: 'invite-1', clientReference: null } } : {}) }] } })
const depsFor = (payload: unknown) => ({ settings, resolveHost: async () => ['93.184.216.34'],
  fetchImpl: (async () => new Response(JSON.stringify(payload), { status: 200 })) as PinnedFetch })
const organization = { name: null, externalOrgId: identity.organizationId }

test('a guest of the session’s team sees the organisation as a member', async () => {
  assert.deepEqual(await organizationLiveSummary(organization, identity, null, depsFor(me('guest', 'guest'))),
    { name: 'Live org', role: 'member' })
})

test('a role this deployment does not model is still refused', async () => {
  await assert.rejects(organizationLiveSummary(organization, identity, null, depsFor(me('auditor', 'member'))))
})
