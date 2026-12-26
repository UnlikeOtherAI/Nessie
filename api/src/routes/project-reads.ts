import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf, teamScopeViewer } from '@nessie/db'
import { z } from 'zod'
import {
  isMirroredUoaTeamMember,
  listProjectDirectory,
  listProjectDirectoryPage,
  listProjectsForUser,
  mapProjectRecord,
  projectInTeamWhere,
  projectViewerCountsInclude,
} from '@nessie/team-admin'
import { projectContentReadLevel } from '@nessie/runtime'
import {
  isAdminActor,
  PaginationParamsSchema,
  parseProjectId,
  parseUserId,
  ProjectDirectoryEntrySchema,
} from '@nessie/schemas'

import { ProjectMemberRecordSchema, ProjectRecordSchema } from '../contracts/team.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { withDirectorySharedTeams, withProjectSharedTeams } from '../services/project-shared-teams.js'
import { requestAdmissionFactsOf } from '../services/request-admission-cache.js'
import { listSelectedTeamPeople } from '../services/selected-team-people.js'
import type { RouteDeps } from './types.js'

const toProjectRecord = mapProjectRecord

/**
 * Reading projects, shaped by what the caller is entitled to see.
 *
 * Split from `routes/projects.ts` — which owns the writes — because the two
 * answer different questions and the file had grown past the size cap. Reading
 * is now genuinely separate from modifying: since projects gained a
 * `visibility`, an organisation member may READ a public project they are not
 * in, while changing it still takes `canModifyProject` (membership, or an
 * organisation owner/admin). Widening the read must never widen the write, and
 * keeping them in separate modules with separate predicates is what stops the
 * next change from collapsing them back together.
 */
export const registerProjectReadRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { isProjectAccessibleToActor, prisma, requireActorContext } = deps

  const projectSearchQuery = z.object({
    query: z.string().trim().min(2).max(200),
    limit: z.coerce.number().int().positive().max(50).optional(),
  })

  const projectViewerOf = (actorContext: NonNullable<ReturnType<typeof requireActorContext>>) => {
    const teamId = selectedTeamIdOf(actorContext.tenant)
    const admitted = requestAdmissionFactsOf(actorContext)
    const viewerIsGuest = admitted && admitted.teamId === teamId && admitted.userId === actorContext.actor.actorId
      ? admitted.isGuest
      : undefined
    return {
      isOrganizationAdmin: isAdminActor(actorContext),
      organizationId: actorContext.tenant.organizationId,
      teamId,
      userId: actorContext.actor.actorId,
      ...(viewerIsGuest !== undefined ? { viewerIsGuest } : {}),
    }
  }

  app.get('/api/v1/tasks/projects', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    // Anybody but an organisation owner or admin only sees the projects they
    // are a member of. The shared reader is the one the `project_list` tool
    // asks too.
    const viewer = projectViewerOf(actorContext)
    const projects = await withProjectSharedTeams(prisma, viewer, await listProjectsForUser(prisma, viewer))

    return createApiResponse(ProjectRecordSchema.array().parse(projects))
  })

  // Every live project in the organisation, shaped by role: outsiders see a
  // project's name, description and members only, so they know it exists and
  // whom to ask; members and organisation owners/admins get the full record.
  // Registered before `/:projectId` so the literal segment is not read as an id.
  app.get('/api/v1/tasks/projects/directory', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const query = parseInput(PaginationParamsSchema, request.query, reply)
    if (!query) return reply
    const viewer = projectViewerOf(actorContext)
    const page = await listProjectDirectoryPage(prisma, viewer, query, {
      personDisplays: deps.personDisplays, uoaIdentity: actorContext.actionContext.uoaIdentity,
    })
    return createApiResponse(ProjectDirectoryEntrySchema.array().parse(
      await withDirectorySharedTeams(prisma, viewer, page.data)), page.meta)
  })

  // Explicit lookup is wider than browsing by exactly one fact: a protected
  // project's limited card can match its name/description. It still carries no
  // board, task, count, source or settings data for a non-member.
  app.get('/api/v1/tasks/projects/search', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(projectSearchQuery, request.query ?? {}, reply)
    if (!query) return reply

    const entries = await listProjectDirectory(
      prisma,
      {
        isOrganizationAdmin: isAdminActor(actorContext),
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        userId: actorContext.actor.actorId,
      },
      {
        includeProtectedMatches: true,
        limit: query.limit ?? 20,
        query: query.query,
        personDisplays:deps.personDisplays,uoaIdentity:actorContext.actionContext.uoaIdentity,
      },
    )
    return createApiResponse(ProjectDirectoryEntrySchema.array().parse(entries))
  })

  /**
   * One project, shaped by what this caller may see of it — the doorway a
   * protected project is opened through, since it is absent from the directory
   * for a non-member.
   *
   * Returns a `ProjectDirectoryEntry`, not a bare `ProjectRecord`, because the
   * answer is a discriminated union: `limited` (name, description, members) for
   * an organisation member outside a public project, `full` for a member or an
   * organisation owner/admin. A non-member of a PROTECTED project is refused
   * with the same `404` a non-existent project gives, so the refusal never
   * confirms the room exists to somebody who may not know.
   */
  app.get('/api/v1/tasks/projects/:projectId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = routeParams(request.params, 'projectId')
    const viewer = projectViewerOf(actorContext)
    const admitted = requestAdmissionFactsOf(actorContext)
    const externalOrgId = admitted && admitted.organizationId === viewer.organizationId
      ? admitted.externalOrgId
      : undefined
    const project = await prisma.project.findFirst({
      where: {
        channelRoot: false,
        deletedAt: null,
        id: projectId,
        organizationId: viewer.organizationId,
        AND: [projectInTeamWhere(viewer.teamId, teamScopeViewer(viewer.userId, viewer.viewerIsGuest))],
      },
      include: {
        ...projectViewerCountsInclude(viewer.userId),
        members: {
          select: {
            role: true,
            userId: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    })
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    const isMember = project.members.some((member) => member.userId === viewer.userId)
      || isMirroredUoaTeamMember(project, viewer)
    if (project.isSecurityProject && !isMember) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    const access = projectContentReadLevel({
      visibility: project.visibility,
      isMember,
      isOrganizationAdmin: project.isSecurityProject ? false : viewer.isOrganizationAdmin,
    })

    const peoplePromise = deps.personDisplays.resolve(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: viewer.teamId,
      userIds: project.members.map(member => member.userId),
      identity: actorContext.actionContext.uoaIdentity,
      ...(externalOrgId !== undefined ? { externalOrgId } : {}),
    })
    const [people, fullRecords] = await Promise.all([
      peoplePromise,
      access === 'limited'
        ? Promise.resolve(null)
        : withProjectSharedTeams(prisma, viewer, [toProjectRecord(project, { viewerCanWrite:
            !project.archivedAt && (viewer.isOrganizationAdmin || isMember) })]),
    ])
    const byId = new Map(people.map(person=>[person.userId,person]))
    const members = project.members.map(member=>({userId:parseUserId(member.userId),
      displayName:byId.get(member.userId)?.displayName ?? null,
      avatarUrl:byId.get(member.userId)?.avatarUrl ?? null,avatarAttachmentId:null}))
    const base = {
      description: project.description,
      id: parseProjectId(project.id),
      members,
      name: project.name,
      visibility: project.visibility as 'public' | 'protected',
    }

    if (access === 'limited') {
      return createApiResponse(ProjectDirectoryEntrySchema.parse({ access: 'limited', ...base }))
    }
    const [record] = fullRecords!
    return createApiResponse(ProjectDirectoryEntrySchema.parse({
      access: 'full',
      ...base,
      project: record,
      viewerIsMember: isMember,
    }))
  })

  app.get('/api/v1/tasks/projects/:projectId/members', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = routeParams(request.params, 'projectId')
    if (!(await isProjectAccessibleToActor(actorContext, projectId))) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    const project = await prisma.project.findFirst({
      where: {
        channelRoot: false,
        deletedAt: null,
        id: projectId,
        organizationId: actorContext.tenant.organizationId,
      },
      include: {
        members: {
          orderBy: { createdAt: 'asc' },
        },
        teams: {
          where: { externalTeamId: { not: null } },
          select: { id: true, externalTeamId: true, externalOrgId: true },
          take: 1,
        },
      },
    })
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    const selectedTeamId = selectedTeamIdOf(actorContext.tenant)
    const mirroredTeam = !project.isSecurityProject ? project.teams[0] : undefined
    const guestTeamId = project.teamId ?? mirroredTeam?.id ?? null
    const userIds = project.members.map((member) => member.userId)
    const uoaIdentity = actorContext.actionContext.uoaIdentity
    const canReadMirroredRoster = Boolean(
      mirroredTeam
      && mirroredTeam.id === selectedTeamId
      && mirroredTeam.externalTeamId
      && mirroredTeam.externalOrgId
      && uoaIdentity?.organizationId === mirroredTeam.externalOrgId
      && uoaIdentity?.teamId === mirroredTeam.externalTeamId
      && deps.uoaIdentityDirectory,
    )
    const [people, guests, teamPeople, teamGuests] = await Promise.all([
      userIds.length > 0
        ? deps.personDisplays.resolve(prisma, { organizationId: actorContext.tenant.organizationId,
            teamId: selectedTeamId,
            ...(uoaIdentity ? { identity: uoaIdentity } : {}),
            userIds })
        : [],
      // Who here is a guest from outside the team (docs/standards/project-guests.md), so colleagues know who reads.
      guestTeamId && userIds.length > 0
        ? prisma.guestSetup.findMany({
          where: { teamId: guestTeamId, userId: { in: userIds } }, select: { userId: true }
        })
        : [],
      canReadMirroredRoster
        ? listSelectedTeamPeople(prisma, {
            identity: uoaIdentity,
            organizationId: actorContext.tenant.organizationId,
            teamId: selectedTeamId,
          }, deps.uoaIdentityDirectory)
        : [],
      canReadMirroredRoster
        ? prisma.guestSetup.findMany({ where: { teamId: selectedTeamId }, select: { userId: true } })
        : [],
    ])
    const byId = new Map(people.map(person => [person.userId, person]))
    const guestIds = new Set(guests.map((row) => row.userId))
    const teamGuestIds = new Set(teamGuests.map((row) => row.userId))
    const explicitUserIds = new Set(project.members.map((member) => member.userId))
    const records = [
      ...project.members.map((m) => ({
        userId: m.userId,
        displayName: byId.get(m.userId)?.displayName ?? null,
        email: byId.get(m.userId)?.email ?? null,
        role: m.role,
        guest: guestIds.has(m.userId),
      })),
      ...teamPeople
        .filter((person) => !explicitUserIds.has(person.id) && !person.deactivatedAt
          && !person.guest && !teamGuestIds.has(person.id))
        .map((person) => ({
          userId: person.id,
          displayName: person.displayName ?? null,
          email: person.email ?? null,
          role: 'member' as const,
          guest: false,
        })),
    ]
    return createApiResponse(ProjectMemberRecordSchema.array().parse(records))
  })
}
