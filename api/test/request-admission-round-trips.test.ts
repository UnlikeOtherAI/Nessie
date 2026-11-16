import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { issueSessionToken } from '../src/auth/session.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'

const id = '00000000-0000-4000-8000-000000000001'
const secret = 'synthetic-admission-round-trip-secret'

/**
 * Counts database round trips the way a pool sees them: a read that starts
 * while another is in flight shares its wait; one that starts after the
 * previous ones settled is a new round trip.
 */
const roundTripCounter = () => {
  let inFlight = 0
  let roundTrips = 0
  const read = async <T>(value: T): Promise<T> => {
    if (inFlight === 0) roundTrips += 1
    inFlight += 1
    await new Promise(resolve => setImmediate(resolve))
    inFlight -= 1
    return value
  }
  return { read, roundTrips: () => roundTrips, reset: () => { roundTrips = 0 } }
}

type World = { user: boolean; revoked: boolean; session: boolean; organization: 'local' | 'uoa' | null;
  team: boolean; member: boolean }

const harness = (world: World, counter = roundTripCounter()) => {
  const prisma = {
    $queryRaw: () => counter.read(world.user ? [{ id, tokenVersion: 0,
      uoaSub: world.organization === 'uoa' ? 'uoa-user' : null, sessionActive: world.session,
      organizationPresent: world.organization !== null,
      externalOrgId: world.organization === 'uoa' ? 'uoa-org' : null,
      selectedTeamId: world.team ? id : null }] : []),
    user: { findUnique: () => counter.read(world.user ? { id, tokenVersion: 0,
      uoaSub: world.organization === 'uoa' ? 'uoa-user' : null } : null) },
    refreshToken: { findFirst: () => counter.read(world.session ? { id: 'session-row' } : null) },
    organization: { findUnique: () => counter.read(world.organization === null ? null
      : { externalOrgId: world.organization === 'uoa' ? 'uoa-org' : null }) },
    team: { findFirst: () => counter.read(world.team ? { id } : null) },
    organizationMember: {
      findUnique: () => counter.read(world.member ? { role: 'owner', deactivatedAt: null } : null),
    },
  } as unknown as PrismaClient
  const admit = createRequestAdmission({ authSecret: secret, getAuthorizationToken, prisma,
    isSessionRevokedById: () => counter.read(world.revoked) })
  return { admit, counter }
}

const tokenFor = async (uoa: boolean): Promise<string> => (await issueSessionToken({
  sub: id, org: id, proj: id, team: id, roles: ['owner'], tv: 0,
  ...(uoa ? { providerId: 'uoa', providerType: 'uoa' as const, uoaIdentity: { subject: 'uoa-user',
    organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 1, assuranceCredentialId: randomUUID() } }
    : { providerId: 'local-bootstrap', providerType: 'local-bootstrap' }),
}, secret, 60)).token

const admitOnce = async (world: World, uoa: boolean) => {
  const { admit, counter } = harness(world)
  const app = Fastify()
  app.get('/probe', async (request, reply) => {
    const state = await admit(request, reply)
    return state ? { admitted: true } : reply
  })
  try {
    const response = await app.inject({ url: '/probe', headers: { authorization: `Bearer ${await tokenFor(uoa)}` } })
    return { status: response.statusCode, code: response.statusCode === 200 ? 'ADMITTED' : response.json().error?.code
      ?? response.json().code, roundTrips: counter.roundTrips() }
  } finally { await app.close() }
}

const admitted: World = { user: true, revoked: false, session: true, organization: 'local', team: true, member: true }

test('the local session checks share one database round trip', async () => {
  const local = await admitOnce(admitted, false)
  assert.equal(local.status, 200)
  // Person, session revocation, session row and organisation together; then the local membership.
  assert.equal(local.roundTrips, 2)
  // A UOA-bound session also reads its selected team in that one round trip, before any UOA call.
  const bound = await admitOnce({ ...admitted, organization: 'uoa' }, true)
  assert.equal(bound.code, 'UOA_AUTHORIZATION_UNAVAILABLE', 'no human authority is configured in this harness')
  assert.equal(bound.roundTrips, 1)
})

test('refusals keep their order when every check runs together', async () => {
  const failing = (changes: Partial<World>) => admitOnce({ ...admitted, ...changes }, false)
  assert.equal((await failing({ user: false, revoked: true, session: false, organization: null })).code,
    'USER_NOT_FOUND')
  assert.equal((await failing({ revoked: true, session: false, organization: null })).code, 'TOKEN_REVOKED')
  assert.equal((await failing({ session: false, organization: null })).code, 'TOKEN_REVOKED')
  assert.equal((await failing({ organization: null })).code, 'NOT_A_MEMBER')
  const bound = (changes: Partial<World>) => admitOnce({ ...admitted, organization: 'uoa', ...changes }, true)
  assert.equal((await bound({ team: false })).code, 'UOA_SELECTED_TEAM_REQUIRED')
  // A UOA session never crosses into a local organisation, whatever its team lookup said.
  assert.equal((await admitOnce(admitted, true)).code, 'UOA_ACCESS_REVOKED')
})
