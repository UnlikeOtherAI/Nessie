import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { listLiveTeamPeopleWithNames } from '@nessie/team-admin'
import { z } from 'zod'
import {
  listProjectDirectory,
  listProjectDirectoryPage,
  listProjectsForUser,
  mapProjectRecord,
  projectCountsInclude,
  resolveProjectAccess,
} from '@nessie/team-admin'
import {
  isAdminActor,
  PaginationParamsSchema,
  parseProjectId,
  parseUserId,
  ProjectDirectoryEntrySchema,
  type AuthorizedActionContext,
  type ProjectDirectoryEntry,
} from '@nessie/schemas'

import { ProjectRecordSchema } from '../contracts/team.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { UoaRosterIdentityError } from '../services/uoa-org-roster.js'
import type { RouteDeps } from './types.js'
import { sendMemberManagementError } from './member-management-errors.js'

const toProjectRecord = mapProjectRecord

const liveBoundPeople = async (
  prisma: RouteDeps['prisma'],
  actorContext: AuthorizedActionContext,
) => {
  const organization = await prisma.organization.findUnique({
    where: { id: actorContext.tenant.organizationId }, select: { externalOrgId: true },
  })
  if (!organization?.externalOrgId) return null
  const identity = actorContext.actionContext.uoaIdentity
  if (!identity) throw new UoaRosterIdentityError('A current UnlikeOtherAI session is required.')
  return listLiveTeamPeopleWithNames(prisma, {
    organizationId: actorContext.tenant.organizationId,
    teamId: selectedTeamIdOf(actorContext.tenant),
    userId: actorContext.actor.actorId,
    uoaIdentity: identity,
  })
}

const refreshDirectoryPeople = async (
  prisma: RouteDeps['prisma'],
  actorContext: AuthorizedActionContext,
  entries: ProjectDirectoryEntry[],
): Promise<ProjectDirectoryEntry[]> => {
  const people = await liveBoundPeople(prisma, actorContext)
  if (people === null) return entries
  const byId = new Map(people.map((person) => [person.userId, person]))
  return entries.map((entry) => ({
    ...entry,
    members: entry.members.flatMap((member) => {
      const person = byId.get(member.userId)
      return person ? [{
        avatarAttachmentId: null,
        avatarUrl: person.avatarImageUrl,
        displayName: person.displayName,
        userId: member.userId,
      }] : []
    }),
  }))
}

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
  const { prisma, requireActorContext } = deps

  const projectSearchQuery = z.object({
    query: z.string().trim().min(2).max(200),
    limit: z.coerce.number().int().positive().max(50).optional(),
  })

  app.get('/api/projects', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    // Anybody but an organisation owner or admin only sees the projects they
    // are a member of. The shared reader is the one the `project_list` tool
    // asks too.
    const projects = await listProjectsForUser(prisma, {
      isOrganizationAdmin: isAdminActor(actorContext),
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    })

    return createApiResponse(ProjectRecordSchema.array().parse(projects))
  })

  // Every live project in the organisation, shaped by role: outsiders see a
  // project's name, description and members only, so they know it exists and
  // whom to ask; members and organisation owners/admins get the full record.
  // Registered before `/:projectId` so the literal segment is not read as an id.
  app.get('/api/projects/directory', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const query = parseInput(PaginationParamsSchema, request.query, reply)
    if (!query) return reply
    const page = await listProjectDirectoryPage(prisma, {
      isOrganizationAdmin: isAdminActor(actorContext),
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    }, query)
    let entries: ProjectDirectoryEntry[]
    try {
      entries = await refreshDirectoryPeople(prisma, actorContext, page.data)
    } catch (error) {
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
    return createApiResponse(ProjectDirectoryEntrySchema.array().parse(entries), page.meta)
  })

  // Explicit lookup is wider than browsing by exactly one fact: a protected
  // project's limited card can match its name/description. It still carries no
  // board, task, count, source or settings data for a non-member.
  app.get('/api/projects/search', async (request, reply) => {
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
      },
    )
    let refreshed: ProjectDirectoryEntry[]
    try {
      refreshed = await refreshDirectoryPeople(prisma, actorContext, entries)
    } catch (error) {
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
    return createApiResponse(ProjectDirectoryEntrySchema.array().parse(refreshed))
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
  app.get('/api/projects/:projectId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = request.params as { projectId: string }
    const viewer = {
      isOrganizationAdmin: isAdminActor(actorContext),
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    }
    const access = await resolveProjectAccess(prisma, viewer, projectId)
    if (access === 'none') {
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
        ...projectCountsInclude,
        members: {
          select: {
            role: true,
            userId: true,
            user: { select: { avatarAttachmentId: true, avatarUrl: true, displayName: true } },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    })
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    // Deactivated people are dropped: a `ProjectMember` row outlives the
    // person's access, and a name on a list is a disclosure of its own.
    let livePeople: Awaited<ReturnType<typeof liveBoundPeople>>
    try {
      livePeople = await liveBoundPeople(prisma, actorContext)
    } catch (error) {
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
    const activeIds = livePeople === null
      ? new Set((await prisma.organizationMember.findMany({
          where: { organizationId: actorContext.tenant.organizationId, deactivatedAt: null },
          select: { userId: true },
        })).map((member) => member.userId))
      : new Set(livePeople.map((person) => person.userId))
    const liveById = new Map(livePeople?.map((person) => [person.userId, person]) ?? [])
    const members = project.members.flatMap((member) => {
      if (!activeIds.has(member.userId)) return []
      const live = liveById.get(member.userId)
      return [livePeople === null ? {
        avatarAttachmentId: member.user.avatarAttachmentId,
        avatarUrl: member.user.avatarUrl,
        displayName: member.user.displayName,
        userId: parseUserId(member.userId),
      } : {
        avatarAttachmentId: null,
        avatarUrl: live?.avatarImageUrl ?? null,
        displayName: live?.displayName ?? null,
        userId: parseUserId(member.userId),
      }]
    })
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
    return createApiResponse(ProjectDirectoryEntrySchema.parse({
      access: 'full',
      ...base,
      project: toProjectRecord(project),
      viewerIsMember: project.members.some((member) => member.userId === viewer.userId),
    }))
  })
}
