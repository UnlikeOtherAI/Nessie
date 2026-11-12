import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { PinnedFetch } from '@nessie/runtime'
import { createUoaOrganisation, discoverUoaCreationContract, lookupUoaCreation } from '../src/uoa-org-provisioning.js'
import { UoaRosterRejectedError, UoaRosterUnavailableError } from '../src/uoa-org-request.js'

test('creation contract, lookup and POST keep the same authenticated registration and operation key', async () => {
  const environment = { UOA_BASE_URL: 'https://uoa.example.test', UOA_DOMAIN: 'product.example.test',
    UOA_CONFIG_URL: 'https://product.example.test/config', UOA_CLIENT_SECRET: 'fixture-only',
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from('unused').toString('base64'), UOA_CONFIG_JWT_KID: 'fixture',
    UOA_JWKS_URL: 'https://product.example.test/jwks', UOA_REDIRECT_URL: 'https://product.example.test/callback' }
  const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]))
  Object.assign(process.env, environment)
  const registrationId = randomUUID(), key = randomUUID()
  const orgId = randomUUID(), teamId = randomUUID()
  const calls: { path: string; method?: string; headers: Headers }[] = []
  let response: unknown = { version: 1, capability: 'org_creation_recovery_v1', registrationId }
  let status = 200
  const deps = { resolveHost: async () => ['93.184.216.34'], fetchImpl: (async (url, init) => {
    calls.push({ path: url.pathname, method: init?.method, headers: new Headers(init?.headers) })
    return new Response(JSON.stringify(response), { status })
  }) as PinnedFetch }
  try {
    const contract = await discoverUoaCreationContract(deps)
    assert.equal(contract.registrationId, registrationId)
    assert.equal(calls[0].path, '/org/creation-contract')
    const binding = { key, contract }
    status = 404
    response = { code: 'CREATION_OPERATION_NOT_FOUND' }
    assert.equal(await lookupUoaCreation(binding, null, deps), null)
    response = { code: 'NOT_FOUND' }
    await assert.rejects(lookupUoaCreation(binding, null, deps), UoaRosterRejectedError)
    response = { code: 'CREATION_RESULT_UNAVAILABLE' }
    await assert.rejects(lookupUoaCreation(binding, null, deps), UoaRosterRejectedError)
    status = 200
    response = { id: orgId, defaultTeam: { id: teamId } }
    assert.deepEqual(await createUoaOrganisation({ name: 'Requested name', ownerUoaSub: 'original-person' },
      deps, undefined, binding), { externalOrgId: orgId, externalTeamId: teamId })
    response = { status: 'committed', organisationId: orgId, teamId }
    assert.deepEqual(await lookupUoaCreation(binding, orgId, deps), { externalOrgId: orgId, externalTeamId: teamId })
    for (const call of calls.slice(1)) {
      assert.equal(call.headers.get('Idempotency-Key'), key)
      assert.equal(call.headers.get('X-UOA-Creation-Registration'), registrationId)
      assert.ok(call.headers.get('Authorization')?.startsWith('Bearer '))
    }
    assert.equal(calls.filter(call => call.method === 'POST').length, 1)
    response = { status: 'committed', organisationId: 'another-parent', teamId }
    await assert.rejects(lookupUoaCreation(binding, orgId, deps), UoaRosterUnavailableError)
    const before = calls.length
    process.env.UOA_BASE_URL = 'https://replacement.example.test'
    await assert.rejects(lookupUoaCreation(binding, null, deps), (error: unknown) =>
      error instanceof UoaRosterRejectedError && error.upstreamCode === 'CREATION_REGISTRATION_CHANGED')
    assert.equal(calls.length, before, 'a replacement deployment is never queried with the old operation')
    process.env.UOA_BASE_URL = environment.UOA_BASE_URL
    response = { version: 0 }
    await assert.rejects(discoverUoaCreationContract(deps), UoaRosterUnavailableError)
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})
