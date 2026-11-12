import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { UoaRosterUnavailableError } from '@nessie/team-admin'

import { registerAccessCheckRoutes, type SystemAdminAuthority } from '../src/routes/access-check.js'
import type { RouteDeps } from '../src/routes/types.js'
import { actorContextFor, externalOrgId, json, rosterDeps, withUoaEnv } from './uoa-team-members-fixture.js'

const harness = async (roles: string[], authority?: SystemAdminAuthority) => {
  const app = Fastify()
  const actor: AuthorizedActionContext = {
    actionContext: { requestId: 'diagnostic-test' },
    actor: { actorId: '00000000-0000-4000-8000-000000000001', actorType: 'user', roles },
    tenant: { organizationId: '00000000-0000-4000-8000-000000000002' },
  }
  const deps = {
    requireActorContext: () => actor,
    requireUserActor: () => true,
  } as unknown as RouteDeps
  registerAccessCheckRoutes(app, deps, authority)
  await app.ready()
  return app
}

const url = '/api/accounts/malformed/access-check?agentId=00000000-0000-4000-8000-000000000003'

for (const role of ['member', 'admin', 'owner', 'superAdmin']) {
  test(`${role} is not platform authority, even with local elevated roles`, async (t) => {
    const app = await harness([role])
    t.after(() => app.close())
    const response = await app.inject({ url })
    assert.equal(response.statusCode, 403)
    assert.equal(response.json().error.code, 'SYSTEM_ADMIN_REQUIRED')
    const capability = await app.inject({ url: '/api/accounts/access-check-capability' })
    assert.deepEqual(capability.json().data, { allowed: false })
    assert.equal(capability.headers['cache-control'], 'no-store')
  })
}

test('a live UOA platform superuser reaches the diagnostic without bypassing subject visibility', async (t) => {
  let asks = 0
  const app = await harness(['member'], async () => { asks += 1; return true })
  t.after(() => app.close())
  assert.deepEqual((await app.inject({ url: '/api/accounts/access-check-capability' })).json().data, { allowed: true })
  const response = await app.inject({ url })
  assert.equal(response.statusCode, 404, 'platform role does not bypass the account lookup/visibility gate')
  assert.equal(response.json().error.code, 'ACCOUNT_NOT_FOUND')
  assert.equal(asks, 2, 'the diagnostic rechecks authority after the UI read')
})

test('UOA role revocation is rechecked on every diagnostic request', async (t) => {
  let allowed = true
  const app = await harness(['owner'], async () => allowed)
  t.after(() => app.close())
  assert.equal((await app.inject({ url })).statusCode, 404)
  allowed = false
  assert.equal((await app.inject({ url })).statusCode, 403)
})

test('an unavailable UOA authority fails closed with a retryable error', async (t) => {
  const app = await harness(['owner'], async () => { throw new UoaRosterUnavailableError('private upstream detail') })
  t.after(() => app.close())
  for (const path of [url, '/api/accounts/access-check-capability']) {
    const response = await app.inject({ url: path })
    assert.equal(response.statusCode, 503)
    assert.equal(response.json().error.code, 'UOA_AUTHORIZATION_UNAVAILABLE')
    assert.doesNotMatch(response.body, /private upstream detail/)
  }
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the default authorizer uses application custody and rechecks live platform authority', async () => {
  await withUoaEnv(async () => {
    let allowed = true
    let unavailable = false
    let reads = 0
    const transport = rosterDeps([], call => {
      assert.equal(new URL(call.url).pathname, '/org/me')
      reads += 1
      return unavailable ? json({ error: 'unavailable' }, 503)
        : json({ org: { org_id: externalOrgId }, system_admin: allowed })
    })
    const app = Fastify()
    registerAccessCheckRoutes(app, {
      requireActorContext: () => actorContextFor(['member']),
      requireUserActor: () => true,
      uoaAssuranceResolver: transport.assuranceResolver,
    } as unknown as RouteDeps, undefined, {
      fetchImpl: transport.fetchImpl, resolveHost: transport.resolveHost,
    })
    try {
      const capability = '/api/accounts/access-check-capability'
      const granted = await app.inject({ url: capability })
      assert.equal(granted.statusCode, 200, granted.body)
      assert.deepEqual(granted.json().data, { allowed: true })
      const diagnostic = await app.inject({ url })
      assert.equal(diagnostic.statusCode, 404, diagnostic.body)
      assert.equal(diagnostic.json().error.code, 'ACCOUNT_NOT_FOUND')
      assert.equal(reads, 2, 'the default path asks UOA again for the diagnostic')
      allowed = false
      assert.deepEqual((await app.inject({ url: capability })).json().data, { allowed: false })
      assert.equal((await app.inject({ url })).statusCode, 403)
      unavailable = true
      for (const path of [url, capability]) {
        const response = await app.inject({ url: path })
        assert.equal(response.statusCode, 503, response.body)
        assert.equal(response.json().error.code, 'UOA_AUTHORIZATION_UNAVAILABLE')
      }
    } finally { await app.close() }
  })
})
