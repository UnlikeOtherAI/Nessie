import assert from 'node:assert/strict'

import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import { PrismaClient } from '@prisma/client'
import {
  parseOrganizationId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { sendApiError } from '../src/lib/api.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerProjectRoutes } from '../src/routes/projects.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createCanonicalUoaAuthorityFixture } from './fixtures/canonical-uoa-authority.js'
import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'

/**
 * Who may create and change a project, through the real `/api/projects` routes
 * and the real entitlement helpers, against a real database.
 *
 * The model (`docs/standards/team-model.md` → "Who may change a project or a
 * channel"): a selected-team member creates a project; every member of it has
 * equal rights, whatever `ProjectMember.role` says. Organisation administrators
 * can change projects inside that selected team without joining each project.
 * Other team members retain the project's public/protected read policy.
 *
 * `requireProjectModifier` is a closure inside `createServerContext`, which
 * needs a whole server to build; the three lines below restate its reply
 * mapping and delegate the decision to the real `canActorModifyProject`.
 */

export const suite = 'e9a1'
export const orgId = `00000000-0000-4000-8000-${suite}00000001`
export const anchorProjectId = `00000000-0000-4000-8000-${suite}00000002`
export const teamId = `00000000-0000-4000-8000-${suite}00000003`

export const creatorUserId = `00000000-0000-4000-8000-${suite}00000010`
export const peerUserId = `00000000-0000-4000-8000-${suite}00000011`
export const outsiderUserId = `00000000-0000-4000-8000-${suite}00000012`
export const orgAdminUserId = `00000000-0000-4000-8000-${suite}00000013`
export const newcomerUserId = `00000000-0000-4000-8000-${suite}00000014`

const userIds = [creatorUserId, peerUserId, outsiderUserId, orgAdminUserId, newcomerUserId]
const roleOf = (userId: string) => (userId === orgAdminUserId ? 'admin' : 'member')
const externalOrgId = `uoa-org-${suite}`
const externalTeamId = `uoa-team-${suite}`
type CanonicalAuthority = Awaited<ReturnType<typeof createCanonicalUoaAuthorityFixture>>

export const actorFor = (userId: string, authority?: CanonicalAuthority): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles: [roleOf(userId)] },
  tenant: { organizationId: parseOrganizationId(orgId), teamId: parseTeamId(teamId) },
  actionContext: { requestId: `req-project-rights-${userId}`, teamId: parseTeamId(teamId),
    ...(authority ? { uoaIdentity: authority.identityFor(userId, externalTeamId) } : {}) },
})

const MEMBERSHIP_ROLES = ['owner', 'admin', 'member', 'viewer'] as const

const buildApp = async (prisma: PrismaClient, authority?: CanonicalAuthority) => {
  const local = createLocalHumanAuthorityFixture(prisma)
  const humanAuthority = authority?.humanAuthority ?? local.humanAuthority
  const helpers = createRequestHelpers(prisma, humanAuthority)
  const app = Fastify()
  app.addHook('preHandler', async (request) => {
    const userId = request.headers['x-test-user']
    if (typeof userId === 'string') {
      const source = actorFor(userId, authority)
      if (authority) {
        const prepared = await authority.prepare(source)
        assert.equal(prepared.decision.status, 'allowed')
        assert.ok(prepared.actorContext)
        assert.deepEqual(prepared.actorContext.actionContext.uoaIdentity, source.actionContext.uoaIdentity,
          'admission must preserve the original identity and assurance credential')
        request.actorContext = prepared.actorContext
      } else {
        request.actorContext = await local.prepare(source)
      }
    }
  })
  const deps = {
    prisma,
    humanAuthority,
    uoaAssuranceResolver: authority?.deps.assuranceResolver,
    uoaReadDeps: authority?.deps ?? {},
    personDisplays: authority?.personDisplays ?? local.personDisplays,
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
  } as unknown as RouteDeps
  registerProjectRoutes(app, deps, authority?.deps)
  await app.ready()
  return app
}

type App = Awaited<ReturnType<typeof buildApp>>

export const call = (
  app: App,
  userId: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  payload?: Record<string, unknown>,
) =>
  app.inject({
    headers: { 'x-test-user': userId },
    method,
    url,
    ...(payload ? { payload } : {}),
  })

const seed = async (prisma: PrismaClient, bound: boolean) => {
  await prisma.organization.create({ data: { id: orgId,
    ...(bound ? { externalOrgId } : { name: `project-rights-${suite}` }) } })
  await prisma.user.createMany({
    data: userIds.map((id, index) => ({ id, ...(bound ? { uoaSub: `uoa-${id}` }
      : { displayName: `Project rights ${index}`, email: `project-rights-${suite}-${index}@test.local` }) })),
  })
  if (!bound) await prisma.organizationMember.createMany({
    data: userIds.map((userId) => ({ organizationId: orgId, role: roleOf(userId), userId })),
  })
  // Everyone stands in the selected team; project membership is independent.
  await prisma.project.create({
    data: { id: anchorProjectId, name: `anchor-${suite}`, organizationId: orgId },
  })
  await prisma.team.create({ data: { id: teamId, projectId: anchorProjectId,
    ...(bound ? { externalOrgId, externalTeamId } : { name: `team-${suite}` }) } })
  await prisma.project.update({ where: { id: anchorProjectId }, data: { teamId } })
  if (!bound) await prisma.teamMember.createMany({
    data: userIds.map((userId) => ({
      role: 'member',
      teamId,
      userId,
    })),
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
  await prisma.project.updateMany({ where: { id: anchorProjectId }, data: { teamId: null } })
  await prisma.team.deleteMany({ where: { id: teamId } })
  await prisma.project.deleteMany({ where: { id: anchorProjectId } })
  await prisma.organizationMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.organization.deleteMany({ where: { id: orgId } })
}

export const withApp = async (
  run: (app: App, prisma: PrismaClient, authority?: CanonicalAuthority) => Promise<void>, bound = false,
) => {
  const prisma = new PrismaClient()
  let authority: CanonicalAuthority | undefined
  let app: App | undefined
  try {
    await cleanup(prisma)
    await seed(prisma, bound)
    if (bound) {
      // The existing custody fixture binds UOA configuration and restores it on close.
      authority = await createCanonicalUoaAuthorityFixture(prisma,
        { externalOrgId, teams: [{ externalTeamId, name: 'Project rights team' }] },
        userIds.map((id, index) => ({ id, name: `Project rights ${index}`, role: roleOf(id) })))
    }
    app = await buildApp(prisma, authority)
    await run(app, prisma, authority)
    if (bound) {
      assert.equal(await prisma.organizationMember.count({ where: { organizationId: orgId } }), 0)
      assert.equal(await prisma.teamMember.count({ where: { teamId } }), 0)
      assert.equal(await prisma.projectMember.count({ where: { projectId: anchorProjectId } }), 0)
      const references = await prisma.user.findMany({ where: { id: { in: userIds } },
        select: { email: true, displayName: true, avatarUrl: true } })
      assert.ok(references.every(user => user.email === null && user.displayName === null && user.avatarUrl === null))
    }
  } finally {
    await app?.close()
    await authority?.close()
    await cleanup(prisma)
    await prisma.$disconnect()
  }
}

// A project made the way a person makes one, with a second member who holds the
// weakest project role there is.
export const createProjectWithPeer = async (app: App, prisma: PrismaClient): Promise<string> => {
  const created = await call(app, creatorUserId, 'POST', '/api/projects', {
    name: `Rights ${suite}`,
    teamId,
  })
  assert.equal(created.statusCode, 201, created.body)
  const projectId = (created.json() as { data: { id: string } }).data.id
  await prisma.projectMember.create({ data: { projectId, role: 'viewer', userId: peerUserId } })
  return projectId
}

export const isProjectMember = async (prisma: PrismaClient, projectId: string, userId: string) =>
  (await prisma.projectMember.count({ where: { projectId, userId } })) > 0
