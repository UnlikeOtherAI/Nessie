import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { invalidateUoaLiveCaches } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { issueSessionToken } from '../src/auth/session.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'
import {
  createHeldUoaRequestAuthorization,
  type UoaRequestAuthorization,
} from '../src/services/uoa-request-authorization.js'

const identity: UoaSessionIdentity = { subject: 'uoa-user', organizationId: 'uoa-org', teamId: 'uoa-team',
  tokenVersion: 1, assuranceCredentialId: randomUUID() }
const allowed: UoaRequestAuthorization = { status: 'allowed', role: 'owner', teamRoles: { 'uoa-team': 'owner' },
  externalTeamIds: ['uoa-team'] }

const counting = (answers: UoaRequestAuthorization[]) => {
  let calls = 0
  const authorize = async () => answers[Math.min(calls++, answers.length - 1)]!
  return { authorize, calls: () => calls }
}

test('an allowed organisation answer is held for thirty minutes; refusals and outages never are', async () => {
  let clock = 1_000_000
  const ok = counting([allowed])
  const held = createHeldUoaRequestAuthorization(ok.authorize, { now: () => clock })
  assert.deepEqual(await held('uoa-org', identity), allowed)
  assert.deepEqual(await held('uoa-org', identity), allowed)
  assert.equal(ok.calls(), 1)
  clock += 30 * 60_000 - 1
  await held('uoa-org', identity)
  assert.equal(ok.calls(), 1, 'still within UOA’s own thirty-minute ceiling')
  clock += 1
  await held('uoa-org', identity)
  assert.equal(ok.calls(), 2, 'asked again once the thirty minutes are over')
  // Another epoch, proof or team is a different asker.
  await held('uoa-org', { ...identity, tokenVersion: 2 })
  await held('uoa-org', { ...identity, assuranceCredentialId: randomUUID() })
  assert.equal(ok.calls(), 4)

  for (const refusal of [{ status: 'forbidden' }, { status: 'unavailable' }] as UoaRequestAuthorization[]) {
    const refused = counting([refusal])
    const heldRefusal = createHeldUoaRequestAuthorization(refused.authorize)
    assert.deepEqual(await heldRefusal('uoa-org', identity), refusal)
    assert.deepEqual(await heldRefusal('uoa-org', identity), refusal)
    assert.equal(refused.calls(), 2)
  }
})

test('a UOA change signal drops held organisation answers at once', async () => {
  const ok = counting([allowed, { status: 'forbidden' }])
  const held = createHeldUoaRequestAuthorization(ok.authorize)
  assert.equal((await held('uoa-org', identity)).status, 'allowed')
  invalidateUoaLiveCaches('another-org')
  assert.equal((await held('uoa-org', identity)).status, 'allowed')
  assert.equal(ok.calls(), 1, 'a signal about another organisation leaves this one held')
  invalidateUoaLiveCaches('uoa-org')
  assert.equal((await held('uoa-org', identity)).status, 'forbidden')
  assert.equal(ok.calls(), 2)
})

test('organisation reads and heartbeats reuse the held answer; other writes ask UOA afresh', async (t) => {
  const id = '00000000-0000-4000-8000-000000000001'
  const secret = 'synthetic-held-admission-secret'
  const prisma = {
    user: { findUnique: async () => ({ id, tokenVersion: 0, uoaSub: 'uoa-user' }) },
    refreshToken: { findFirst: async () => ({ id: 'session-row' }) },
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    team: { findFirst: async () => ({ id, externalTeamId: 'uoa-team' }) },
  } as unknown as PrismaClient
  const ok = counting([allowed])
  const admit = createRequestAdmission({ authSecret: secret, getAuthorizationToken, prisma,
    isSessionRevokedById: async () => false, authorizeUoaRequest: ok.authorize })
  const app = Fastify()
  t.after(() => app.close())
  const probe = async (request: Parameters<typeof admit>[0], reply: Parameters<typeof admit>[1]) =>
    (await admit(request, reply)) ? { admitted: true } : reply
  app.get('/read', { config: { sessionAuthority: 'organization' } }, probe)
  app.post('/write', { config: { sessionAuthority: 'organization' } }, probe)
  app.post('/heartbeat', { config: { sessionAuthority: 'organization', reusableHumanAdmission: true } }, probe)
  const token = (await issueSessionToken({ sub: id, org: id, proj: id, team: id, roles: ['owner'], tv: 0,
    providerId: 'uoa', providerType: 'uoa', uoaIdentity: identity }, secret, 60)).token
  const send = async (method: 'GET' | 'POST', url: string) => (await app.inject({ method, url,
    headers: { authorization: `Bearer ${token}` }, ...(method === 'POST' ? { payload: {} } : {}) })).statusCode

  assert.equal(await send('GET', '/read'), 200)
  assert.equal(await send('GET', '/read'), 200)
  assert.equal(await send('POST', '/heartbeat'), 200)
  assert.equal(ok.calls(), 1, 'reads and the heartbeat share one UOA answer')
  assert.equal(await send('POST', '/write'), 200)
  assert.equal(await send('POST', '/write'), 200)
  assert.equal(ok.calls(), 3, 'every other write asks UOA again')
})
