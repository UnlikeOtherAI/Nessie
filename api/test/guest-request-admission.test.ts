import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify, { type FastifyContextConfig } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { guestReachOf, NO_SELECTED_TEAM_ID } from '@nessie/db'
import type { GuestAuthorityAdmission, GuestAuthorityDecision } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { issueSessionToken } from '../src/auth/session.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'

const userId = '00000000-0000-4000-8000-000000000001'
const orgId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000003'
const sharedA = '00000000-0000-4000-8000-00000000000a'
const sharedB = '00000000-0000-4000-8000-00000000000b'
const notShared = '00000000-0000-4000-8000-00000000000c'
const secret = 'synthetic-guest-admission-secret'

type World = {
  organization: 'uoa' | 'local'
  decision: GuestAuthorityDecision['status']
  setupStanding: string | null
  projectIds: string[]
  withGuestAuthority?: boolean
}

const allowed = (standingId: string): GuestAuthorityDecision => ({
  status: 'allowed',
  recheckBy: new Date(Date.now() + 60_000),
  entitlements: { kind: 'uoa-guest', organizationId: orgId, organizationRole: 'guest', teamId,
    externalTeamId: 'uoa-team', standing: { standingId, clientReference: null }, userId },
})

const harness = (world: World) => {
  const asked: Array<{ fresh: boolean | undefined }> = []
  const guestAuthority: GuestAuthorityAdmission = async (_scope, options) => {
    asked.push({ fresh: options?.fresh })
    if (world.decision === 'allowed') return allowed('invite-1')
    if (world.decision === 'denied') return { status: 'denied', interactionRequired: false }
    return { status: 'unavailable' }
  }
  const prisma = {
    user: { findUnique: async () => ({ id: userId, tokenVersion: 0, uoaSub: 'uoa-user' }) },
    refreshToken: { findFirst: async () => ({ id: 'session-row' }) },
    organization: { findUnique: async () => ({ externalOrgId: world.organization === 'uoa' ? 'uoa-org' : null }) },
    team: { findFirst: async () => ({ id: teamId, externalOrgId: 'uoa-org', externalTeamId: 'uoa-team',
      systemManaged: false }) },
    organizationMember: { findUnique: async () => ({ role: 'member', deactivatedAt: null }) },
    guestSetup: { findUnique: async () => world.setupStanding ? { standingId: world.setupStanding } : null },
    projectMember: { findMany: async () => world.projectIds.map((projectId) => ({ projectId })) },
  } as unknown as PrismaClient
  const admit = createRequestAdmission({ authSecret: secret, getAuthorizationToken, prisma,
    isSessionRevokedById: async () => false,
    ...(world.withGuestAuthority === false ? {} : { guestAuthority }) })
  return { admit, asked }
}

const guestToken = async (proj: string): Promise<string> => (await issueSessionToken({
  sub: userId, org: orgId, proj, team: teamId, roles: ['guest'], tv: 0, standing: 'guest',
  providerId: 'uoa', providerType: 'uoa', uoaIdentity: { subject: 'uoa-user', organizationId: 'uoa-org',
    teamId: 'uoa-team', tokenVersion: 1, assuranceCredentialId: randomUUID() },
}, secret, 60)).token

const request = async (world: World, options: {
  config?: FastifyContextConfig; method?: 'GET' | 'POST'; proj?: string
} = {}) => {
  const { admit, asked } = harness(world)
  const app = Fastify()
  let admitted: AuthorizedActionContext | null = null
  app.route({ method: options.method ?? 'GET', url: '/probe', config: options.config ?? {},
    handler: async (req, reply) => {
      const state = await admit(req, reply)
      if (!state) return reply
      admitted = state.actorContext
      return { authority: state.authority }
    } })
  try {
    const response = await app.inject({ method: options.method ?? 'GET', url: '/probe',
      headers: { authorization: `Bearer ${await guestToken(options.proj ?? sharedB)}` } })
    const body = response.json() as { authority?: string; error?: { code?: string }; code?: string }
    return { status: response.statusCode, code: body.error?.code ?? body.code ?? body.authority,
      asked, actor: admitted as AuthorizedActionContext | null }
  } finally { await app.close() }
}

const guestWorld: World = { organization: 'uoa', decision: 'allowed', setupStanding: 'invite-1',
  projectIds: [sharedA, sharedB] }
const guestRoute = { guest: true } as FastifyContextConfig

test('a guest is admitted on a route opened for guests, with its reach and no team', async () => {
  const result = await request(guestWorld, { config: guestRoute })
  assert.equal(result.status, 200)
  assert.equal(result.code, 'guest')
  const actor = result.actor!
  assert.deepEqual(actor.actor.roles, ['guest'])
  assert.equal(actor.tenant.teamId, NO_SELECTED_TEAM_ID)
  assert.equal(actor.tenant.projectId, sharedB, 'the session project, while it is still shared')
  assert.deepEqual(actor.actionContext.uoaTeamRoles, {})
  assert.deepEqual(guestReachOf(actor.tenant), { kind: 'projects', teamId, projectIds: [sharedA, sharedB] })
  // A read may rely on a held decision; a write asks UnlikeOtherAI again.
  assert.deepEqual(result.asked, [{ fresh: false }])
  const write = await request(guestWorld, { config: guestRoute, method: 'POST' })
  assert.equal(write.status, 200)
  assert.deepEqual(write.asked, [{ fresh: true }])
})

test('a session project that is no longer shared falls back to the first shared one', async () => {
  const result = await request(guestWorld, { config: guestRoute, proj: notShared })
  assert.equal(result.actor?.tenant.projectId, sharedA)
  const none = await request({ ...guestWorld, projectIds: [] }, { config: guestRoute, proj: notShared })
  assert.equal(none.status, 200)
  assert.equal(none.actor?.tenant.projectId, undefined)
  assert.deepEqual(guestReachOf(none.actor!.tenant)?.projectIds, [])
})

test('every other authenticated route refuses a guest before asking UnlikeOtherAI', async () => {
  for (const config of [{}, { sessionAuthority: 'organization' }, { sessionAuthority: 'billing' },
    { sessionAuthority: 'selected-team' }] as FastifyContextConfig[]) {
    const result = await request(guestWorld, { config })
    assert.equal(result.status, 403, JSON.stringify(config))
    assert.equal(result.code, 'GUEST_NOT_ALLOWED', JSON.stringify(config))
    assert.deepEqual(result.asked, [], JSON.stringify(config))
  }
})

test('a route opened for guests admits them as guests whatever authority it asks of members', async () => {
  const result = await request(guestWorld, { config: { guest: true, sessionAuthority: 'organization' } })
  assert.equal(result.status, 200)
  assert.equal(result.code, 'guest')
  assert.equal(result.actor?.tenant.teamId, NO_SELECTED_TEAM_ID)
})

test('a changed standing, a refusal or an outage never admits the guest', async () => {
  const renew = await request({ ...guestWorld, setupStanding: 'invite-0' }, { config: guestRoute })
  assert.equal(renew.code, 'UOA_SELECTED_TEAM_REQUIRED')
  const notSetUp = await request({ ...guestWorld, setupStanding: null }, { config: guestRoute })
  assert.equal(notSetUp.code, 'UOA_SELECTED_TEAM_REQUIRED')
  const denied = await request({ ...guestWorld, decision: 'denied' }, { config: guestRoute })
  assert.equal(denied.code, 'UOA_SELECTED_TEAM_REQUIRED')
  const outage = await request({ ...guestWorld, decision: 'unavailable' }, { config: guestRoute })
  assert.equal(outage.status, 503)
  assert.equal(outage.code, 'UOA_AUTHORIZATION_UNAVAILABLE')
  const unconfigured = await request({ ...guestWorld, withGuestAuthority: false }, { config: guestRoute })
  assert.equal(unconfigured.status, 503)
})

test('a guest claim never enters an organisation that is not bound to UnlikeOtherAI', async () => {
  const result = await request({ ...guestWorld, organization: 'local' }, { config: guestRoute })
  assert.equal(result.status, 403)
  assert.equal(result.code, 'GUEST_NOT_ALLOWED')
  assert.deepEqual(result.asked, [])
})
