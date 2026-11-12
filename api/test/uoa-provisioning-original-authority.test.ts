import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { AuthorizedActionContextSchema, type UoaSessionIdentity } from '@nessie/schemas'
import { UoaRosterIdentityError, UoaRosterUnavailableError } from '@nessie/team-admin'
import type { PinnedFetch } from '@nessie/runtime'
import { prepareProvisioningRecovery } from '../src/services/uoa-provisioning-recovery.js'
import type { UoaRequestAuthorization } from '../src/services/uoa-request-authorization.js'

test('creation refreshes captured original authority before every external operation', async () => {
  const environment = { UOA_BASE_URL: 'https://uoa.example.test', UOA_DOMAIN: 'product.example.test',
    UOA_CONFIG_URL: 'https://product.example.test/config', UOA_CLIENT_SECRET: 'fixture-only',
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from('unused').toString('base64'), UOA_CONFIG_JWT_KID: 'fixture',
    UOA_JWKS_URL: 'https://product.example.test/jwks', UOA_REDIRECT_URL: 'https://product.example.test/callback' }
  const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]))
  Object.assign(process.env, environment)
  const original = { subject: 'original-human', organizationId: 'original-org', teamId: 'original-team',
    tokenVersion: 3, assuranceCredentialId: randomUUID() }
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorId: randomUUID(), actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: randomUUID(), teamId: randomUUID() },
    actionContext: { requestId: randomUUID(), uoaIdentity: original },
  })
  let authority: UoaRequestAuthorization = { status: 'allowed', role: 'owner' }
  let admissions = 0
  let requests = 0
  const deps = { authorizeUoa: async (org: string, identity: UoaSessionIdentity | undefined) => {
    admissions += 1
    assert.equal(org, original.organizationId)
    assert.deepEqual(identity, original, 'a later actor mutation cannot replace the prepared original')
    return authority
  } }
  const transport = { resolveHost: async () => ['93.184.216.34'], fetchImpl: (async url => {
    requests += 1
    return url.pathname === '/org/creation-contract'
      ? new Response(JSON.stringify({ version: 1, capability: 'org_creation_recovery_v1', registrationId: 'registration-1' }))
      : new Response(JSON.stringify({ code: 'CREATION_OPERATION_NOT_FOUND' }), { status: 404 })
  }) as PinnedFetch }
  try {
    const prepared = await prepareProvisioningRecovery(actor, 'organization', deps, transport)
    actor.actionContext.uoaIdentity = { ...original, assuranceCredentialId: randomUUID() }
    assert.equal(await prepared.recovery.lookup(randomUUID()), null)
    assert.equal(requests, 2)
    await prepared.currentDeps()
    assert.equal(admissions, 3)
    authority = { status: 'unavailable' }
    await assert.rejects(prepared.recovery.lookup(randomUUID()), UoaRosterUnavailableError)
    await assert.rejects(prepared.currentDeps(), UoaRosterUnavailableError)
    authority = { status: 'forbidden' }
    await assert.rejects(prepared.recovery.lookup(randomUUID()), UoaRosterIdentityError)
    assert.equal(requests, 2, 'revocation and outage prevent the status read and POST')
    authority = { status: 'allowed', role: 'owner' }
    assert.equal(await prepared.recovery.lookup(randomUUID()), null)
    assert.equal(requests, 3, 'the same original recovers when authority becomes available')
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})
