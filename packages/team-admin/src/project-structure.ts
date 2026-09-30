import type { PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { freshTeamAuthority, readCurrentTeamDescriptor } from '@nessie/runtime'
import {
  isAdminRole,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  parseUserId,
  type ProjectDirectoryEntry,
  type ProjectRecord,
  type TeamRecord,
} from '@nessie/schemas'

import { seedDefaultBoard } from './board-structure.js'
import { readTeamPeople } from './team-people.js'
import { ProjectValidationError, requireStructureName } from './project-validation.js'
import { readTeamProductMetadata } from './team-product-metadata.js'

/**
 * Project reads and creation inside the original real Team. Clicked routes and
 * assistant tools share this implementation; Team creation uses the separate
 * directory relay and creates no project or content admission.
 */

// The columns every project starts with. Historically in `api/src/services/board.ts`;
// it lives here because project creation is now shared with the worker and a
// project created from chat must get the same board a clicked one gets.
export const projectCountsInclude = {
  members: { select: { userId: true, role: true } },
  channels: { select: { id: true } },
} as const

type ProjectWithCounts = {
  id: string
  name: string
  avatarEmoji: string | null
  avatarAttachmentId: string | null
  description?: string | null
  visibility: string
  organizationId: string
  createdAt: Date
  members: { userId: string; role: string }[]
  channels: { id: string }[]
  teamId: string | null
}

export const mapProjectRecord = (project: ProjectWithCounts): ProjectRecord => ({
  id: parseProjectId(project.id),
  name: project.name,
  avatarEmoji: project.avatarEmoji,
  avatarAttachmentId: project.avatarAttachmentId,
  description: project.description ?? null,
  organizationId: parseOrganizationId(project.organizationId),
  visibility: project.visibility as ProjectRecord['visibility'],
  memberCount: project.members.length,
  teamCount: project.teamId ? 1 : 0,
  channelCount: project.channels.length,
  createdAt: project.createdAt.toISOString(),
})

/**
 * Who is asking about a project. `isOrganizationAdmin` is an organisation owner
 * **or** admin (`isAdminRole` / `isAdminActor`), resolved by the caller from the
 * original fresh admission — the pair `docs/standards/team-model.md` names as the
 * only people who reach a project they are not a member of.
 */
export type ProjectViewer = {
  isOrganizationAdmin: boolean
  organizationId: string
  userId: string
}

/** The caller's boolean is presentation context; the original proof decides access. */
const projectViewerAuthority = async (viewer: ProjectViewer) => {
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== viewer.organizationId
    || authority.scope.principalKind !== 'user' || authority.scope.principalId !== viewer.userId) {
    throw new TeamScopeError('Project access requires the original acting person and Team.')
  }
  return {
    teamId: authority.scope.teamId,
    administrator: isAdminRole(authority.organizationRole),
  }
}

const verifyProjectViewerAfterRead = async (authority: { administrator: boolean }): Promise<void> => {
  const current = await freshTeamAuthority()
  if (authority.administrator && !isAdminRole(current.organizationRole)) {
    throw new TeamScopeError('Project management authority changed during the read.')
  }
}

/**
 * Project entitlement: an organisation owner or admin reaches every project in
 * the original Team; everybody else only the projects they are an explicit
 * `ProjectMember` of, whatever that row's role. `'all'` means "no project
 * filter inside the original Team".
 *
 * This is the predicate behind `GET /api/projects`, the task list, the board
 * and the iterations routes, and — because every member of a project has equal
 * rights in it — `canModifyProject` too. It is here so the `project_list` tool
 * asks the same question rather than a second one that could answer
 * differently.
 */
export const listAccessibleProjectIds = async (
  prisma: PrismaClient,
  viewer: ProjectViewer,
): Promise<string[] | 'all'> => {
  const authority = await projectViewerAuthority(viewer)
  if (authority.administrator) return 'all'
  const memberships = await prisma.projectMember.findMany({
    where: {
      userId: viewer.userId,
      project: { organizationId: viewer.organizationId, teamId: authority.teamId, deletedAt: null },
    },
    select: { projectId: true },
  })
  await freshTeamAuthority()
  return memberships.map((membership) => membership.projectId)
}

/** The reads the board-edit question needs, so it runs inside a transaction too. */
export type ProjectAccessReader = Pick<PrismaClient, 'project' | 'projectMember'>

export const isProjectAccessibleToUser = async (
  prisma: ProjectAccessReader,
  viewer: ProjectViewer,
  projectId: string,
): Promise<boolean> => {
  const authority = await projectViewerAuthority(viewer)
  // A soft-deleted project is gone for everybody, organisation admins included:
  // every route that gates on this refuses it with the read's own 404.
  const project = await prisma.project.count({
    where: { id: projectId, organizationId: viewer.organizationId, teamId: authority.teamId, deletedAt: null },
  })
  await verifyProjectViewerAfterRead(authority)
  if (project === 0) return false
  if (authority.administrator) return true
  return (
    (await prisma.projectMember.count({
      where: { projectId, userId: viewer.userId },
    })) > 0
  )
}

/**
 * Resolve how a viewer may read ONE project — the question a direct URL asks,
 * which is different from what the browse listing shows.
 *
 * - `'full'` — a project member, an organisation owner/admin, or ANY
 *   organisation member looking at a `public` project. Public means browsable
 *   without joining, so there is nothing to withhold.
 * - `'limited'` — an organisation member opening a `protected` project they are
 *   not in. Name, description and members: enough to know it exists and whom to
 *   ask. This is the arm that makes a protected project reachable at all, since
 *   it is deliberately absent from the directory for this person.
 * - `'none'` — no such project, soft-deleted, or another organisation's.
 *
 * Note which way round the two middle arms go, because an earlier revision of
 * the spec had them swapped in prose (while its own route table and test plan
 * had them this way). Returning `'limited'` for public and `'none'` for
 * protected would be exactly backwards: it would withhold a room anyone may
 * browse, and make a protected room unreachable by direct URL — which is the
 * only way in, and the "discoverable, not invisible" half of decision 4.
 *
 * `canModifyProject` is deliberately NOT this predicate. Reading a public
 * project is now wider than changing it, and collapsing the two would hand
 * every organisation member write access to every board, field, source,
 * iteration and watcher.
 */
export const resolveProjectAccess = async (
  prisma: PrismaClient,
  viewer: ProjectViewer,
  projectId: string,
): Promise<'none' | 'limited' | 'full'> => {
  const authority = await projectViewerAuthority(viewer)
  const project = await prisma.project.findUnique({
    where: { id: projectId, teamId: authority.teamId, deletedAt: null },
    select: {
      organizationId: true,
      visibility: true,
      members: { where: { userId: viewer.userId }, select: { id: true }, take: 1 },
    },
  })
  await verifyProjectViewerAfterRead(authority)
  if (!project || project.organizationId !== viewer.organizationId) return 'none'
  if (project.members.length > 0 || authority.administrator) return 'full'
  if (project.visibility === 'public') return 'full'
  return 'limited'
}

/** The list `GET /api/projects` returns, scoped by the entitlement above. */
export const listProjectsForUser = async (
  prisma: PrismaClient,
  viewer: ProjectViewer,
): Promise<ProjectRecord[]> => {
  const authority = await projectViewerAuthority(viewer)
  const accessible = await listAccessibleProjectIds(prisma, viewer)
  const projects = await prisma.project.findMany({
    where: {
      channelRoot: false,
      deletedAt: null,
      organizationId: viewer.organizationId,
      teamId: authority.teamId,
      ...(accessible === 'all'
        ? {}
        : {
            OR: [
              { id: { in: accessible } },
              { visibility: 'public' },
            ],
          }),
    },
    include: projectCountsInclude,
    orderBy: { createdAt: 'asc' },
  })
  await verifyProjectViewerAfterRead(authority)
  return projects.map(mapProjectRecord)
}

/**
 * Every live project in the original Team, shaped by who is asking
 * (`ProjectDirectoryEntrySchema`). Any active organisation member may read it:
 * a person outside a project learns its name, description and members and
 * nothing else, so they know who to ask; a member of it, or an organisation
 * owner or admin, gets the full record too.
 *
 * The limited row is built field by field rather than by deleting keys from the
 * full one, so a field added to the project read can never reach an outsider by
 * default. Only active organisation members are listed as members.
 */
export const listProjectDirectory = async (
  prisma: PrismaClient,
  viewer: ProjectViewer,
  options: {
    /** Explicit search is the doorway through which a protected project is discoverable. */
    includeProtectedMatches?: boolean
    limit?: number
    query?: string
  } = {},
): Promise<ProjectDirectoryEntry[]> => {
  const authority = await projectViewerAuthority(viewer)
  const query = options.query?.trim()
  const [projects, people] = await Promise.all([
    prisma.project.findMany({
      where: {
        channelRoot: false,
        deletedAt: null,
        organizationId: viewer.organizationId,
        teamId: authority.teamId,
        // Non-members only see public projects in the directory; protected
        // projects are hidden from them. Members and admins see everything.
        ...(authority.administrator
          ? {}
          : {
              OR: [
                { visibility: 'public' },
                { members: { some: { userId: viewer.userId } } },
                // Protected projects stay absent from the browse directory,
                // but an explicit name/description search may reveal their
                // limited card (team-model.md: discoverable, not invisible).
                ...(options.includeProtectedMatches && query
                  ? [{ visibility: 'protected' as const }]
                  : []),
              ],
            }),
        ...(query
          ? {
              AND: [{
                OR: [
                  { name: { contains: query, mode: 'insensitive' as const } },
                  { description: { contains: query, mode: 'insensitive' as const } },
                ],
              }],
            }
          : {}),
      },
      include: {
        ...projectCountsInclude,
        members: {
          select: {
            role: true,
            userId: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { createdAt: 'asc' },
      ...(options.limit ? { take: options.limit } : {}),
    }),
    readTeamPeople(viewer.organizationId),
  ])
  await verifyProjectViewerAfterRead(authority)
  return projects.map((project): ProjectDirectoryEntry => {
    const members = project.members
      .flatMap((member) => {
        const person = people.get(member.userId)
        return person ? [{
        avatarAttachmentId: null,
        avatarUrl: null,
        displayName: person.displayName,
        userId: parseUserId(member.userId),
        }] : []
      })
    const viewerIsMember = project.members.some((member) => member.userId === viewer.userId)
    const base = {
      description: project.description,
      id: parseProjectId(project.id),
      members,
      name: project.name,
      visibility: project.visibility as ProjectDirectoryEntry['visibility'],
    }
    if (!viewerIsMember && !authority.administrator) {
      return { access: 'limited', ...base }
    }
    return { access: 'full', ...base, project: mapProjectRecord(project), viewerIsMember }
  })
}

/** The original Team's live directory descriptor and its product project ids. */
export const listTeamsForOrganization = async (
  prisma: PrismaClient,
  input: { organizationId: string; projectIds?: string[]; viewerUserId?: string },
): Promise<(TeamRecord & { memberCount: number; externallyManaged: boolean })[]> => {
  const descriptor = await readCurrentTeamDescriptor()
  if (descriptor.organizationId !== input.organizationId) throw new TeamScopeError()
  const [team, projects, people] = await Promise.all([
    readTeamProductMetadata(input.organizationId),
    prisma.project.findMany({ where: { organizationId: input.organizationId, teamId: descriptor.id,
      deletedAt: null, channelRoot: false }, select: { id: true } }),
    readTeamPeople(input.organizationId),
  ])
  await freshTeamAuthority()
  if (team.id !== descriptor.id) throw new TeamScopeError()
  const projectIds = projects.map((project) => project.id)
  if (input.projectIds && !projectIds.some((id) => input.projectIds!.includes(id))) return []
  return [{
    callProvider: team.callProvider as TeamRecord['callProvider'],
    createdAt: team.createdAt,
    // UOA holds a bound team's name, so a rename here is relayed to UOA
    // rather than written locally; a surface uses this to say so. The external
    // id itself is never exposed — a surface needs the fact, not the identifier.
    externallyManaged: descriptor.externalTeamId !== null,
    id: parseTeamId(team.id),
    memberCount: people.size,
    ...(input.viewerUserId
      ? { viewerIsMember: people.has(input.viewerUserId) }
      : {}),
    organizationId: parseOrganizationId(input.organizationId),
    name: descriptor.name,
    projectIds: projectIds.map(parseProjectId),
  }]
}

export { ProjectValidationError } from './project-validation.js'

/** The one channel every new project starts with. */
export const PROJECT_DEFAULT_CHANNEL_NAME = 'general'

/**
 * Create a project owned by the acting user.
 *
 * The membership is deliberately a single row — the person who asked for it,
 * role `owner`. A project is not announced to the organisation and no other
 * member is added: an org administrator reaches shared projects in this Team, but the
 * *audience* of what lands inside it starts as one person.
 */
export const createProjectForUser = async (
  prisma: PrismaClient,
  input: {
    name: string
    organizationId: string
    teamId: string
    userId: string
    visibility?: 'public' | 'protected'
  },
): Promise<ProjectRecord> => {
  const name = requireStructureName(input.name, 'Project')
  const visibility = input.visibility ?? 'public'
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== input.organizationId || authority.scope.teamId !== input.teamId
    || authority.scope.principalKind !== 'user' || authority.scope.principalId !== input.userId) {
    throw new TeamScopeError('Project creation must retain the original person and Team.')
  }
  if (!(await readTeamPeople(input.organizationId)).has(input.userId)) {
    throw new ProjectValidationError('You are not allowed to create a project in that team')
  }
  const project = await prisma.$transaction(async (tx) => {
    const created = await tx.project.create({
      data: {
        name,
        organizationId: input.organizationId,
        teamId: authority.scope.teamId,
        visibility,
        members: { create: { userId: input.userId, role: 'owner' } },
        // A project starts with its own #general and nothing else. Memberless and
        // public like every seeded channel, and in the project's own team — never
        // the organisation's shared channel root.
        channels: {
          create: {
            label: PROJECT_DEFAULT_CHANNEL_NAME,
            slug: PROJECT_DEFAULT_CHANNEL_NAME,
            organizationId: input.organizationId,
            teamId: authority.scope.teamId,
            visibility: 'public',
          },
        },
      },
      include: projectCountsInclude,
    })
    // Its first board, with that board's ticket types, in the same
    // transaction: no project is committed without a board, and no board
    // without its types.
    await seedDefaultBoard(tx, created)
    return created
  })
  await freshTeamAuthority()
  return mapProjectRecord(project)
}

export { createTeamForUser } from './team-creation.js'
