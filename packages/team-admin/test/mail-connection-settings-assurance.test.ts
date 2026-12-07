import assert from 'node:assert/strict'
import test from 'node:test'

import type { UoaAssuranceResolver } from '@nessie/runtime'

import { withMailConnectionSettingsAccess } from '../src/mail-connection-settings-access.js'

// An assured session: its live UOA read can only be signed through the assurance resolver.
const UOA_ENV = {
  UOA_DOMAIN: 'nessie.test',
  UOA_CONFIG_URL: 'https://api.nessie.test/api/auth/sso/config',
  UOA_CONFIG_JWT_KID: 'kid-1',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from('not used before the resolver').toString('base64'),
  UOA_CLIENT_SECRET: 'secret',
}

const prisma = {
  organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-1' }) },
  user: { findUnique: async () => ({ uoaSub: 'subject-1' }) },
  $transaction: async () => { throw new Error('the connection lock is never reached in this test') },
} as never

const actor = {
  actionContext: { requestId: 'request-1', uoaIdentity: {
    organizationId: 'uoa-org-1', subject: 'subject-1', teamId: 'uoa-team-1', tokenVersion: 1,
    assuranceCredentialId: 'credential-1' } },
  actor: { actorId: 'user-1', actorType: 'user' },
  tenant: { organizationId: 'organization-1', teamId: 'team-1' },
} as never

const viewer = (assuranceResolver?: UoaAssuranceResolver) => ({
  organizationId: 'organization-1', teamId: 'team-1', userId: 'user-1', isManager: true,
  ...(assuranceResolver ? { assuranceResolver } : {}),
})

const read = (assuranceResolver?: UoaAssuranceResolver) => withMailConnectionSettingsAccess(
  prisma, viewer(assuranceResolver), { id: '6bbffac9-58ba-41ba-94bd-34f0fbcb703b', kind: 'comms' }, actor,
  async () => 'settings')

test('an assured session reaches its assurance resolver when it opens an address\'s settings', async (t) => {
  const saved = Object.fromEntries(Object.keys(UOA_ENV).map((key) => [key, process.env[key]]))
  Object.assign(process.env, UOA_ENV)
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  // Without the resolver the read is refused before UOA is asked: the 500 seen on 7 Dec 2026.
  await assert.rejects(read(), { message: 'UOA_AUTHORIZATION_UNAVAILABLE' })

  const scopes: unknown[] = []
  const resolver: UoaAssuranceResolver = async (scope) => {
    scopes.push(scope)
    throw new Error('RESOLVER_REACHED')
  }
  await assert.rejects(read(resolver), { message: 'RESOLVER_REACHED' })
  assert.equal(scopes.length, 1)
  assert.equal((scopes[0] as { assuranceCredentialId?: string }).assuranceCredentialId, 'credential-1')
})
