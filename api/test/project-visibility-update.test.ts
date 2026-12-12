import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import { PrismaClient } from '@prisma/client'
import {
  parseOrganizationId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { sendApiError } from '../src/lib/api.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerProjectRoutes } from '../src/sections/tasks/routes/projects.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * A project's visibility, changed through the real `PATCH /api/v1/tasks/projects/:id`
 * — the control Project › Settings › General puts on screen (admin overhaul
 * plan §10.7; the route always accepted it and no screen offered it).
 *
 * The rules it must keep (`docs/standards/team-model.md`): changing a project
 * is any member of it, or an organisation owner or admin, and a refusal is the
 * read's own 404; only `public` and `protected` are a person's to choose —
 * `private` is never selectable; and the change is what an outsider then sees,
 * a protected project answering them with its limited card.
 *
 * The harness mirrors `project-equal-rights-routes.test.ts`: the real routes
 * and the real entitlement helpers against a real database, with the three
 * lines of `requireProjectModifier`'s reply mapping restated.
 */

const suite = 'f5a5'
const orgId = `00000000-0000-4000-8000-${suite}00000001`
const anchorProjectId = `00000000-0000-4000-8000-${suite}00000002`
const teamId = `00000000-0000-4000-8000-${suite}00000003`
const memberUserId = `00000000-0000-4000-8000-${suite}00000010`
const outsiderUserId = `00000000-0000-4000-8000-${suite}00000011`
const orgAdminUserId = `00000000-0000-4000-8000-${suite}00000012`
const userIds = [memberUserId, outsiderUserId, orgAdminUserId]
const roleOf = (userId: string) => (userId === orgAdminUserId ? 'admin' : 'member')

const dbTest = process.env.DATABASE_URL ? test : test.skip

const actorFor = (userId: string): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles: [roleOf(userId)] },
  tenant: { organizationId: parseOrganizationId(orgId), teamId: parseTeamId(teamId) },
  actionContext: { requestId: `req-project-visibility-${userId}`, teamId: parseTeamId(teamId) },
})

const MEMBERSHIP_ROLES = ['owner', 'admin', 'member', 'viewer'] as const

const buildApp = async (prisma: PrismaClient) => {
  const helpers = createRequestHelpers(prisma)
  const app = Fastify()
  app.addHook('preHandler', async (request) => {
    const userId = request.headers['x-test-user']
    if (typeof userId === 'string') {
      ;(request as FastifyRequest & { actorContext?: AuthorizedActionContext }).actorContext =
        actorFor(userId)
    }
  })
  await app.register(async (scopedApp) => {
    registerProjectRoutes(scopedApp, {
      prisma,
      MEMBERSHIP_ROLES,
      isProjectAccessibleToActor: helpers.isProjectAccessibleToActor,
      requireActorContext: (request: FastifyRequest, reply: FastifyReply) => {
        const context = (request as FastifyRequest & { actorContext?: AuthorizedActionContext })
          .actorContext
        if (context) return context
        sendApiError(reply, 401, 'AUTH_REQUIRED', 'Authentication required')
        return null
      },
      requireProjectModifier: async (
        actorContext: AuthorizedActionContext,
        projectId: string,
        reply: FastifyReply,
      ) => {
        if (await helpers.canActorModifyProject(actorContext, projectId)) return true
        sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
        return false
      },
      resolveMembershipRole: (role: string | undefined) =>
        role === undefined
          ? 'member'
          : (MEMBERSHIP_ROLES as readonly string[]).includes(role) ? role : null,
    } as unknown as RouteDeps)
  }, { prefix: '/api/v1/tasks' })
  await app.ready()
  return app
}

type App = Awaited<ReturnType<typeof buildApp>>

const call = (
  app: App,
  userId: string,
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  payload?: Record<string, unknown>,
) => app.inject({ headers: { 'x-test-user': userId }, method, url, ...(payload ? { payload } : {}) })

const seed = async (prisma: PrismaClient) => {
  await prisma.organization.create({ data: { id: orgId, name: `project-visibility-${suite}` } })
  await prisma.user.createMany({
    data: userIds.map((id, index) => ({
      displayName: `Project visibility ${index}`,
      email: `project-visibility-${suite}-${index}@test.local`,
      id,
    })),
  })
  await prisma.organizationMember.createMany({
    data: userIds.map((userId) => ({ organizationId: orgId, role: roleOf(userId), userId })),
  })
  await prisma.project.create({ data: { id: anchorProjectId, name: `anchor-${suite}`, organizationId: orgId } })
  await prisma.team.create({ data: { id: teamId, name: `team-${suite}`, projectId: anchorProjectId } })
  await prisma.teamMember.createMany({
    data: [memberUserId, outsiderUserId].map((userId) => ({ role: 'member', teamId, userId })),
  })
}

const cleanup = async (prisma: PrismaClient) => {
  await prisma.auditLog.deleteMany({ where: { organizationId: orgId } })
  const projects = await prisma.project.findMany({
    where: { organizationId: orgId, id: { not: anchorProjectId } },
    select: { id: true },
  })
  const projectIds = projects.map((project) => project.id)
  await prisma.projectMember.deleteMany({ where: { projectId: { in: [...projectIds, anchorProjectId] } } })
  await prisma.boardColumn.deleteMany({ where: { board: { projectId: { in: projectIds } } } })
  await prisma.board.deleteMany({ where: { projectId: { in: projectIds } } })
  await prisma.project.deleteMany({ where: { id: { in: projectIds } } })
  await prisma.teamMember.deleteMany({ where: { teamId } })
  await prisma.team.deleteMany({ where: { id: teamId } })
  await prisma.project.deleteMany({ where: { id: anchorProjectId } })
  await prisma.organizationMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.organization.deleteMany({ where: { id: orgId } })
}

const withApp = async (run: (app: App, prisma: PrismaClient) => Promise<void>) => {
  const prisma = new PrismaClient()
  const app = await buildApp(prisma)
  try {
    await cleanup(prisma)
    await seed(prisma)
    await run(app, prisma)
  } finally {
    await app.close()
    await cleanup(prisma)
    await prisma.$disconnect()
  }
}

const createProject = async (app: App): Promise<string> => {
  const created = await call(app, memberUserId, 'POST', '/api/v1/tasks/projects', { name: `Visibility ${suite}`, teamId })
  assert.equal(created.statusCode, 201, created.body)
  return (created.json() as { data: { id: string } }).data.id
}

const storedVisibility = async (prisma: PrismaClient, projectId: string) =>
  (await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { visibility: true } })).visibility

dbTest('a project member makes the project protected, and an outsider then reads only its card', async () => {
  await withApp(async (app, prisma) => {
    const projectId = await createProject(app)
    assert.equal(await storedVisibility(prisma, projectId), 'public')

    const changed = await call(app, memberUserId, 'PATCH', `/api/v1/tasks/projects/${projectId}`, { visibility: 'protected' })
    assert.equal(changed.statusCode, 200, changed.body)
    assert.equal((changed.json() as { data: { visibility: string } }).data.visibility, 'protected')
    assert.equal(await storedVisibility(prisma, projectId), 'protected')

    // The list Settings › General reads its current value from says so too.
    const listed = await call(app, memberUserId, 'GET', '/api/v1/tasks/projects')
    const entry = (listed.json() as { data: { id: string; visibility: string }[] }).data
      .find((project) => project.id === projectId)
    assert.equal(entry?.visibility, 'protected')

    // Somebody outside the project now gets the limited card, not the project.
    const outside = await call(app, outsiderUserId, 'GET', `/api/v1/tasks/projects/${projectId}`)
    assert.equal(outside.statusCode, 200, outside.body)
    assert.equal((outside.json() as { data: { access: string } }).data.access, 'limited')

    const reopened = await call(app, memberUserId, 'PATCH', `/api/v1/tasks/projects/${projectId}`, { visibility: 'public' })
    assert.equal(reopened.statusCode, 200, reopened.body)
    assert.equal(await storedVisibility(prisma, projectId), 'public')
    const readable = await call(app, outsiderUserId, 'GET', `/api/v1/tasks/projects/${projectId}`)
    assert.equal((readable.json() as { data: { access: string } }).data.access, 'full')
  })
})

dbTest('an organisation admin outside the project may change its visibility', async () => {
  await withApp(async (app, prisma) => {
    const projectId = await createProject(app)
    const changed = await call(app, orgAdminUserId, 'PATCH', `/api/v1/tasks/projects/${projectId}`, { visibility: 'protected' })
    assert.equal(changed.statusCode, 200, changed.body)
    assert.equal(await storedVisibility(prisma, projectId), 'protected')
  })
})

dbTest('somebody outside the project cannot change its visibility, and learns nothing from the refusal', async () => {
  await withApp(async (app, prisma) => {
    const projectId = await createProject(app)
    const refused = await call(app, outsiderUserId, 'PATCH', `/api/v1/tasks/projects/${projectId}`, { visibility: 'protected' })
    assert.equal(refused.statusCode, 404, refused.body)
    assert.equal((refused.json() as { error: { code: string } }).error.code, 'PROJECT_NOT_FOUND')
    assert.equal(await storedVisibility(prisma, projectId), 'public')
  })
})

dbTest('private is not a visibility a person chooses for a project', async () => {
  await withApp(async (app, prisma) => {
    const projectId = await createProject(app)
    const refused = await call(app, memberUserId, 'PATCH', `/api/v1/tasks/projects/${projectId}`, { visibility: 'private' })
    assert.equal(refused.statusCode, 400, refused.body)
    assert.equal(await storedVisibility(prisma, projectId), 'public')
  })
})
