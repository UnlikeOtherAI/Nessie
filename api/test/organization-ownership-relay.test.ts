import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { createUoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'
import { registerOrganizationOwnershipRoutes } from '../src/routes/organization-ownership.js'
import {
  actorContextFor, base, externalOrgId, json, rosterDeps, type StubCall, withUoaEnv,
} from './uoa-organization-members-fixture.js'

const makeApp = (calls: StubCall[], role: string, status = 200) => {
  const actorContext = actorContextFor([role])
  const app = Fastify({ logger: false })
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId }) },
    $transaction: async () => assert.fail('Bound ownership never writes local membership'),
  } as unknown as PrismaClient
  registerOrganizationOwnershipRoutes(app, {
    prisma, uoaIdentityDirectory: createUoaIdentityDirectory(), requireActorContext: () => actorContext,
  } as Parameters<typeof registerOrganizationOwnershipRoutes>[1],
    rosterDeps(calls, () => json(status === 200 ? { id: externalOrgId, ownerId: 'usr_recipient' } : { error: { code: 'FORBIDDEN' } }, status), role))
  return app
}

test('bound handover names the provider subject and explicitly requests outgoing Admin using the caller assertion', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = makeApp(calls, 'owner')
    // The deliberately incomplete audit double may log an unavailable audit sink, as existing
    // relay fixtures do. It may never enter a local membership transaction.
    mock.method(console, 'error', () => undefined)
    try {
      const response = await app.inject({ method: 'POST', url: '/api/v1/identity/organization/ownership-transfer', payload: { memberId: 'usr_recipient' } })
      assert.equal(response.statusCode, 200)
      const write = calls.find((call) => call.method === 'POST')
      assert.ok(write)
      assert.equal(new URL(write.url).pathname, new URL(`${base}/transfer-ownership`).pathname)
      assert.ok(write.subjectAssertion)
      assert.equal(write.hasAccessToken, false)
      assert.deepEqual(JSON.parse(write.body ?? '{}'), { newOwnerId: 'usr_recipient', previousOwnerRole: 'admin' })
    } finally { mock.restoreAll(); await app.close() }
  })
})

test('the provider’s owner-only refusal remains authoritative for an Admin or stale Owner', async () => {
  await withUoaEnv(async () => {
    for (const role of ['admin', 'owner']) {
      const calls: StubCall[] = []; const app = makeApp(calls, role, 403)
      try {
        const response = await app.inject({ method: 'POST', url: '/api/v1/identity/organization/ownership-transfer', payload: { memberId: 'usr_recipient' } })
        assert.equal(response.statusCode, 403)
        assert.equal(response.json().error.code, 'ORGANIZATION_MEMBERS_REJECTED')
      } finally { await app.close() }
    }
  })
})
