import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'
import type { UoaRosterDeps } from '@nessie/team-admin'

import { sendApiError } from '../src/lib/api.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerProjectRoutes } from '../src/routes/projects.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (uoaRoster?: UoaRosterDeps) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const externalOrgId = `uoa-project-${randomUUID()}`
  const externalTeamId = `uoa-team-${randomUUID()}`
  const anchorProjectId = randomUUID()
  const teamId = randomUUID()
  const memberId = randomUUID()
  const ownerId = randomUUID()
  const targetId = randomUUID()
  const users = [memberId, ownerId, targetId]
  const subject = (userId: string) => `subject-${userId}`

  await prisma.organization.create({ data: { id: organizationId, name: null, externalOrgId } })
  await prisma.user.createMany({ data: users.map((id) => ({ id, uoaSub: subject(id) })) })
  await prisma.organizationPrincipal.createMany({ data: users.map((userId) => ({
    organizationId, userId, uoaSub: subject(userId),
  })) })
  await prisma.productAccountLink.createMany({ data: users.map((userId) => ({
    organizationId, productSlug: 'nessie', status: 'linked', userId,
    activeOrgId: externalOrgId, activeTeamId: externalTeamId,
    uoaSub: subject(userId), uoaTokenVersion: 1,
  })) })
  await prisma.project.create({ data: { id: anchorProjectId, organizationId, name: null } })
  await prisma.team.create({ data: { id: teamId, projectId: anchorProjectId, name: null,
    externalOrgId, externalTeamId } })
  await prisma.project.update({ where: { id: anchorProjectId }, data: { teamId } })

  const actorFor = (userId: string, owner = false): AuthorizedActionContext => ({
    actor: { actorType: 'user', actorId: userId, roles: [owner ? 'owner' : 'member'] },
    tenant: { organizationId: parseOrganizationId(organizationId), teamId: parseTeamId(teamId) },
    actionContext: { requestId: randomUUID(), teamId: parseTeamId(teamId),
      uoaIdentity: { organizationId: externalOrgId, subject: subject(userId),
        teamId: externalTeamId, tokenVersion: 1 } },
  })
  const helpers = createRequestHelpers(prisma)
  const app = Fastify()
  app.addHook('preHandler', async (request) => {
    const userId = request.headers['x-test-user']
    if (typeof userId === 'string') {
      ;(request as FastifyRequest & { actorContext?: AuthorizedActionContext }).actorContext =
        actorFor(userId, userId === ownerId)
    }
  })
  const routeDeps = {
    prisma,
    MEMBERSHIP_ROLES: ['owner', 'admin', 'member', 'viewer'],
    // The fixture supplies an already-admitted request context. This route
    // proof isolates live member-profile hydration; project authorization is
    // covered by its own selected-team tests.
    isProjectAccessibleToActor: async () => true,
    requireActorContext: (request: FastifyRequest, reply: FastifyReply) => {
      const context = (request as FastifyRequest & { actorContext?: AuthorizedActionContext }).actorContext
      if (context) return context
      sendApiError(reply, 401, 'AUTH_REQUIRED', 'Authentication required')
      return null
    },
    requireProjectModifier: async (actor: AuthorizedActionContext, projectId: string, reply: FastifyReply) => {
      if (await helpers.canActorModifyProject(actor, projectId)) return true
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return false
    },
    resolveMembershipRole: (role?: string) => role ?? 'member',
  } as unknown as RouteDeps
  registerProjectRoutes(app, routeDeps, { ...(uoaRoster ? { uoaRoster } : {}) })
  await app.ready()

  const cleanup = async () => {
    // The organization owns this fixture; cascade its bound hierarchy intact
    // instead of detaching an anchor the database deliberately protects.
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: users } } })
    await app.close()
    await prisma.$disconnect()
  }
  return { anchorProjectId, app, cleanup, externalOrgId, memberId, organizationId, ownerId,
    externalTeamId, prisma, targetId, teamId }
}

const call = (app: Awaited<ReturnType<typeof seed>>['app'], userId: string,
  method: 'GET' | 'PATCH' | 'POST' | 'DELETE', url: string, payload?: Record<string, unknown>) =>
  app.inject({ headers: { 'x-test-user': userId }, method, url, ...(payload ? { payload } : {}) })

dbTest('bound project member profiles use the current team roster and preserve known UOA failures', async () => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const privateKeyPem = pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
  const suffix = randomUUID()
  const priorEnvironment = {
    UOA_BASE_URL: process.env.UOA_BASE_URL,
    UOA_CLIENT_SECRET: process.env.UOA_CLIENT_SECRET,
    UOA_CONFIG_JWT_KID: process.env.UOA_CONFIG_JWT_KID,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: process.env.UOA_CONFIG_JWT_PRIVATE_KEY_B64,
    UOA_CONFIG_URL: process.env.UOA_CONFIG_URL,
    UOA_DOMAIN: process.env.UOA_DOMAIN,
    UOA_JWKS_URL: process.env.UOA_JWKS_URL,
    UOA_REDIRECT_URL: process.env.UOA_REDIRECT_URL,
  }
  process.env.UOA_BASE_URL = 'https://uoa.example.test'
  process.env.UOA_CLIENT_SECRET = 'project-member-test-secret'
  process.env.UOA_CONFIG_JWT_KID = `project-member-${suffix}`
  process.env.UOA_CONFIG_JWT_PRIVATE_KEY_B64 = Buffer.from(privateKeyPem).toString('base64')
  process.env.UOA_CONFIG_URL = 'https://nessie.example.test/config'
  process.env.UOA_DOMAIN = 'nessie.example.test'
  process.env.UOA_JWKS_URL = 'https://nessie.example.test/.well-known/jwks.json'
  process.env.UOA_REDIRECT_URL = 'https://app.example.test/auth/uoa/callback'
  let authority: 'available' | 'refused' | 'unavailable' = 'available'
  let rosterSubject: string | null = null
  const requestedPaths: string[] = []
  const uoaRoster: UoaRosterDeps = {
    uoaConfigured: true,
    resolveHost: async () => ['8.8.8.8'],
    fetchImpl: async (input) => {
      if (authority === 'unavailable') throw new Error('UOA is offline')
      if (authority === 'refused') return Response.json({ code: 'ACCESS_DENIED' }, { status: 403 })
      const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url)
      requestedPaths.push(url.pathname)
      assert.ok(rosterSubject, 'the fixture must seed the expected UOA subject before reading the roster')
      return Response.json({ data: [{
        orgRole: 'member',
        subject: rosterSubject,
        status: 'ACTIVE',
        teamRole: 'member',
        identity: { displayName: 'Current UOA name' },
      }], meta: { hasMore: false } })
    },
  }
  let context: Awaited<ReturnType<typeof seed>> | undefined
  try {
    context = await seed(uoaRoster)
    rosterSubject = `subject-${context.memberId}`
    const { app, memberId, organizationId, prisma, teamId, targetId } = context
    const project = await prisma.project.create({ data: {
      organizationId, teamId, name: `Project members ${suffix}`,
    } })
    await prisma.projectMember.createMany({ data: [memberId, targetId].map((userId) => ({
      projectId: project.id, role: 'viewer', userId,
    })) })

    const response = await call(app, memberId, 'GET', `/api/projects/${project.id}/members`)
    assert.deepEqual(requestedPaths, [
      `/org/organisations/${context.externalOrgId}/teams/${context.externalTeamId}/members`,
    ], 'the admitted route reads the selected UOA team roster')
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().data, [{
      userId: memberId,
      displayName: 'Current UOA name',
      email: null,
      role: 'viewer',
    }], 'a product grant is returned only while its stable principal is on this live team')

    authority = 'refused'
    const refused = await call(app, memberId, 'GET', `/api/projects/${project.id}/members`)
    assert.equal(refused.statusCode, 403, refused.body)
    assert.equal(refused.json().error.code, 'SCOPE_ENTITLEMENT_DENIED')

    authority = 'unavailable'
    const unavailable = await call(app, memberId, 'GET', `/api/projects/${project.id}/members`)
    assert.equal(unavailable.statusCode, 503, unavailable.body)
    assert.equal(unavailable.headers['retry-after'], '5')
  } finally {
    if (context) await context.cleanup()
    for (const [key, value] of Object.entries(priorEnvironment)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

dbTest('a bound team project member keeps equal rights over a genuine Nessie project', async () => {
  const context = await seed()
  const { app, organizationId, memberId, prisma, teamId } = context
  try {
    const project = await prisma.project.create({ data: {
      organizationId, teamId, name: `Product project ${randomUUID()}`,
    } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: memberId, role: 'viewer' } })
    const response = await call(app, memberId, 'PATCH', `/api/projects/${project.id}`, {
      name: 'Renamed by a project member',
    })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal((await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).name,
      'Renamed by a project member')
  } finally {
    await context.cleanup()
  }
})

dbTest('a bound team anchor refuses project membership edits without local projections', async () => {
  const context = await seed()
  const { anchorProjectId, app, ownerId, prisma } = context
  try {
    assert.equal(await prisma.organizationMember.count({ where: { organizationId: context.organizationId } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { teamId: context.teamId } }), 0)
    assert.equal(await prisma.projectMember.count({ where: { projectId: anchorProjectId } }), 0)
    const added = await call(app, ownerId, 'POST', `/api/projects/${anchorProjectId}/members`, {
      userId: context.targetId,
    })
    assert.equal(added.statusCode, 409, added.body)
    assert.equal(added.json().error.code, 'TEAM_PROJECT_MEMBERSHIP_MANAGED_BY_SSO')
    const removed = await call(app, ownerId, 'DELETE',
      `/api/projects/${anchorProjectId}/members/${ownerId}`)
    assert.equal(removed.statusCode, 409, removed.body)
    assert.equal(await prisma.projectMember.count({ where: { projectId: anchorProjectId } }), 0)
  } finally {
    await context.cleanup()
  }
})
