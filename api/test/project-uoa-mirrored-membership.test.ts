import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import { PrismaClient } from '@prisma/client'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import {
  parseOrganizationId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { sendApiError } from '../src/lib/api.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerProjectRoutes } from '../src/routes/projects.js'
import type { RouteDeps } from '../src/routes/types.js'
import { projectUpdateRecorder } from './support/project-update-recorder.js'

const suite = 'f048'
const orgId = `00000000-0000-4000-8000-${suite}00000001`
const anchorProjectId = `00000000-0000-4000-8000-${suite}00000002`
const publicProjectId = `00000000-0000-4000-8000-${suite}00000003`
const securityProjectId = `00000000-0000-4000-8000-${suite}00000004`
const teamId = `00000000-0000-4000-8000-${suite}00000005`

const ownerUserId = `00000000-0000-4000-8000-${suite}00000010`
const memberUserId = `00000000-0000-4000-8000-${suite}00000011`
const guestUserId = `00000000-0000-4000-8000-${suite}00000012`
const userIds = [ownerUserId, memberUserId, guestUserId]

const externalOrgId = `uoa-org-${suite}`
const externalTeamId = `uoa-team-${suite}`
const uoaSubOf = (userId: string) => `uoa-sub-${suite}-${userIds.indexOf(userId)}`
const roleOf = (userId: string) => (userId === ownerUserId ? 'owner' : 'member')

const dbTest = process.env.DATABASE_URL ? test : test.skip

const actorFor = (userId: string): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles: [roleOf(userId)] },
  tenant: { organizationId: parseOrganizationId(orgId), teamId: parseTeamId(teamId) },
  actionContext: {
    requestId: `req-uoa-mirrored-${userId}`,
    teamId: parseTeamId(teamId),
    uoaIdentity: { organizationId: externalOrgId, subject: uoaSubOf(userId), teamId: externalTeamId },
  } as AuthorizedActionContext['actionContext'],
})

const uoaIdentityDirectory = {
  listCurrent: async () => [
    { displayName: 'Owner', orgRole: 'owner', uoaSub: uoaSubOf(ownerUserId) },
    { displayName: 'Member', orgRole: 'member', uoaSub: uoaSubOf(memberUserId) },
    { displayName: 'Guest', orgRole: 'member', teamRole: 'guest', uoaSub: uoaSubOf(guestUserId) },
  ],
}

// Directory and detail reads hydrate explicit members separately from the
// mirrored team roster. Both must read the same selected-team fixture.
const personDisplays: LivePersonDisplayResolver = {
  invalidateOrganization: () => {},
  resolve: async (_prisma, input) => {
    assert.equal(input.organizationId, orgId)
    assert.equal(input.teamId, teamId)
    assert.equal(input.identity?.organizationId, externalOrgId)
    assert.equal(input.identity?.teamId, externalTeamId)
    const people = await uoaIdentityDirectory.listCurrent()
    return input.userIds.map(userId => {
      const person = people.find(row => row.uoaSub === uoaSubOf(userId))
      assert.ok(person)
      return { userId, subject: person.uoaSub, displayName: person.displayName,
        email: null, avatarUrl: null, lifecycle: 'active' }
    })
  },
}

const MEMBERSHIP_ROLES = ['owner', 'admin', 'member', 'viewer'] as const

const buildApp = async (prisma: PrismaClient, updates: ReturnType<typeof projectUpdateRecorder>) => {
  const helpers = createRequestHelpers(prisma)
  const app = Fastify()
  app.addHook('preHandler', async (request) => {
    const userId = request.headers['x-test-user']
    if (typeof userId === 'string') {
      ;(request as FastifyRequest & { actorContext?: AuthorizedActionContext }).actorContext = actorFor(userId)
    }
  })
  const deps = {
    prisma,
    personDisplays,
    realtimeHub: updates.realtimeHub,
    uoaIdentityDirectory,
    MEMBERSHIP_ROLES,
    isProjectAccessibleToActor: helpers.isProjectAccessibleToActor,
    requireActorContext: (request: FastifyRequest, reply: FastifyReply) => {
      const context = (request as FastifyRequest & { actorContext?: AuthorizedActionContext }).actorContext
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
      role === undefined ? 'member' : (MEMBERSHIP_ROLES as readonly string[]).includes(role) ? role : null,
  } as unknown as RouteDeps
  registerProjectRoutes(app, deps)
  await app.ready()
  return app
}

const call = (
  app: Awaited<ReturnType<typeof buildApp>>,
  userId: string,
  method: 'GET' | 'PATCH' | 'POST',
  url: string,
  payload?: unknown,
) => app.inject({
  headers: { 'x-test-user': userId },
  method,
  ...(payload === undefined ? {} : { payload }),
  url,
})

const cleanup = async (prisma: PrismaClient) => {
  await prisma.guestSetup.deleteMany({ where: { teamId } })
  await prisma.organization.deleteMany({ where: { id: orgId } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
}

const seed = async (prisma: PrismaClient) => {
  await cleanup(prisma)
  await prisma.user.createMany({
    data: userIds.map((id, i) => ({
      displayName: `UOA User ${i}`,
      email: `uoa-${suite}-${i}@example.test`,
      id,
      uoaSub: uoaSubOf(id),
    })),
  })
  await prisma.organization.create({
    data: { externalOrgId, id: orgId, name: `UOA Org ${suite}` },
  })
  await prisma.project.create({
    data: { id: anchorProjectId, name: 'Team Anchor', organizationId: orgId, visibility: 'public' },
  })
  await prisma.team.create({
    data: { externalOrgId, externalTeamId, id: teamId, name: 'Engineering', projectId: anchorProjectId },
  })
  await prisma.project.update({ where: { id: anchorProjectId }, data: { teamId } })
  await prisma.project.create({
    data: {
      id: publicProjectId,
      name: 'Other Public Project',
      organizationId: orgId,
      teamId,
      visibility: 'public',
      members: { create: [{ role: 'owner', userId: ownerUserId }] },
    },
  })
  await prisma.project.create({
    data: {
      id: securityProjectId,
      isSecurityProject: true,
      name: 'Security Vault',
      organizationId: orgId,
      teamId,
      visibility: 'protected',
      members: { create: [{ role: 'owner', userId: ownerUserId }] },
    },
  })
  // Only the owner has a local ProjectMember row on the anchor; memberUserId does NOT.
  await prisma.projectMember.create({
    data: { projectId: anchorProjectId, role: 'owner', userId: ownerUserId },
  })
  // guestUserId is a team guest with NO explicit ProjectMember row on the anchor.
  await prisma.guestSetup.create({
    data: { teamId, userId: guestUserId },
  })
}

dbTest('non-guest UOA team member can read, list, and edit mirrored anchor project without local ProjectMember row', async (t) => {
  const prisma = new PrismaClient()
  const updates = projectUpdateRecorder(orgId, teamId)
  const app = await buildApp(prisma, updates)
  await seed(prisma)
  t.after(async () => {
    await app.close()
    await cleanup(prisma)
    await prisma.$disconnect()
  })

  // 1. Project list reports viewerCanWrite=true + membershipManagedBySso=true for anchor, viewerCanWrite=false for unjoined public.
  const listed = await call(app, memberUserId, 'GET', '/api/v1/tasks/projects')
  assert.equal(listed.statusCode, 200, listed.body)
  const listedData = listed.json().data as Array<{
    id: string
    membershipManagedBySso?: boolean
    viewerCanWrite?: boolean
    viewerCanManageArchive?: boolean
  }>
  const anchorRow = listedData.find((row) => row.id === anchorProjectId)
  const publicRow = listedData.find((row) => row.id === publicProjectId)
  assert.equal(anchorRow?.membershipManagedBySso, true)
  assert.equal(anchorRow?.viewerCanWrite, true)
  assert.equal(anchorRow?.viewerCanManageArchive, true)
  assert.equal(publicRow?.membershipManagedBySso, false)
  assert.equal(publicRow?.viewerCanWrite, false)
  assert.equal(publicRow?.viewerCanManageArchive, false)

  // 2. Directory & single-project read mark the member as viewerIsMember=true (never "You are not a member").
  const dir = await call(app, memberUserId, 'GET', '/api/v1/tasks/projects/directory')
  assert.equal(dir.statusCode, 200, dir.body)
  const dirAnchor = (dir.json().data as Array<{
    id: string; access: string; viewerIsMember?: boolean; project?: { viewerCanManageArchive: boolean }
  }>)
    .find((entry) => entry.id === anchorProjectId)
  assert.equal(dirAnchor?.access, 'full')
  assert.equal(dirAnchor?.viewerIsMember, true)
  assert.equal(dirAnchor?.project?.viewerCanManageArchive, true)

  const single = await call(app, memberUserId, 'GET', `/api/v1/tasks/projects/${anchorProjectId}`)
  assert.equal(single.statusCode, 200, single.body)
  assert.equal(single.json().data.access, 'full')
  assert.equal(single.json().data.viewerIsMember, true)
  assert.equal(single.json().data.members.find((member: { userId: string }) =>
    member.userId === ownerUserId)?.displayName, 'Owner')
  assert.equal(single.json().data.project.viewerCanWrite, true)
  assert.equal(single.json().data.project.viewerCanManageArchive, true)
  const readable = await call(app, memberUserId, 'GET', `/api/v1/tasks/projects/${publicProjectId}`)
  assert.equal(readable.statusCode, 200, readable.body)
  assert.equal(readable.json().data.project.viewerCanManageArchive, false)

  // 3. Project members endpoint includes active non-guest UOA team members and excludes uninvited guests.
  const membersRes = await call(app, memberUserId, 'GET', `/api/v1/tasks/projects/${anchorProjectId}/members`)
  assert.equal(membersRes.statusCode, 200, membersRes.body)
  const memberIds = (membersRes.json().data as Array<{ userId: string }>).map((m) => m.userId)
  assert.equal(memberIds.includes(ownerUserId), true)
  assert.equal(memberIds.includes(memberUserId), true)
  assert.equal(memberIds.includes(guestUserId), false)

  // 4. Non-guest UOA team member can modify the mirrored anchor project.
  const patched = await call(app, memberUserId, 'PATCH', `/api/v1/tasks/projects/${anchorProjectId}`, {
    description: 'Updated by UOA team member',
  })
  assert.equal(patched.statusCode, 200, patched.body)
  updates.assertProjects(anchorProjectId)

  // 5. Security invariants: guest without explicit ProjectMember and security project stay 404.
  const guestPatch = await call(app, guestUserId, 'PATCH', `/api/v1/tasks/projects/${anchorProjectId}`, {
    description: 'Guest attempt',
  })
  assert.equal(guestPatch.statusCode, 404, guestPatch.body)

  const guestMembers = await call(app, guestUserId, 'GET', `/api/v1/tasks/projects/${anchorProjectId}/members`)
  assert.equal(guestMembers.statusCode, 404, guestMembers.body)

  const securityPatch = await call(app, memberUserId, 'PATCH', `/api/v1/tasks/projects/${securityProjectId}`, {
    description: 'Security attempt',
  })
  assert.equal(securityPatch.statusCode, 404, securityPatch.body)
  updates.assertProjects(anchorProjectId)
})
