import { Prisma, type PrismaClient } from '@prisma/client'
import { projectInTeamWhere } from '@nessie/db'
import { buildPage, decodeKeysetCursor, resolvePageLimit, parseProjectId, parseUserId,
  type PaginationParams, type ProjectDirectoryEntry } from '@nessie/schemas'
import { listLiveTeamPeopleWithNames } from './live-team-people.js'
import { mapProjectRecord, projectCountsInclude, type ProjectViewer } from './project-structure.js'
import type { UoaRosterDeps } from './uoa-org-roster.js'

type DirectoryOptions = { includeProtectedMatches?: boolean; limit?: number; query?: string }

const directoryWhere = (viewer: ProjectViewer, options: DirectoryOptions): Prisma.ProjectWhereInput => {
  const query = options.query?.trim()
  return {
    channelRoot: false,
    deletedAt: null,
    organizationId: viewer.organizationId,
    // Non-members only see public projects in the directory; protected
    // projects are hidden from them. Members and admins see everything.
    ...(viewer.isOrganizationAdmin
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
    AND: [
      projectInTeamWhere(viewer.teamId),
      ...(query
        ? [{
            OR: [
              { name: { contains: query, mode: 'insensitive' as const } },
              { description: { contains: query, mode: 'insensitive' as const } },
            ],
          }]
        : []),
    ],
  }
}

const readDirectory = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  viewer: ProjectViewer,
  teamPeople: Awaited<ReturnType<typeof listLiveTeamPeopleWithNames>>,
  options: {
    /** Explicit search is the doorway through which a protected project is discoverable. */
    includeProtectedMatches?: boolean
    limit?: number
    query?: string
    page?: PaginationParams
  } = {},
) => {
  const cursor = decodeKeysetCursor(options.page?.cursor)
  const backward = options.page?.direction === 'backward'
  const boundary = cursor ? { OR: [
    { createdAt: backward ? { gt: cursor.createdAt } : { lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, id: backward ? { gt: cursor.id } : { lt: cursor.id } },
  ] } : {}
  const projects = await prisma.project.findMany({
    where: { AND: [directoryWhere(viewer, options), boundary] },
    include: {
      ...projectCountsInclude,
      members: {
        select: { role: true, userId: true },
        orderBy: { createdAt: 'asc' },
      },
    },
    orderBy: [{ createdAt: backward ? 'asc' : 'desc' }, { id: backward ? 'asc' : 'desc' }],
    ...(options.limit ? { take: options.limit } : {}),
  })
  const currentPeople = new Map(teamPeople.map((person) => [person.userId, person]))
  const data = projects.map((project): ProjectDirectoryEntry => {
    const members = project.members.flatMap((member) => {
      const person = currentPeople.get(member.userId)
      return person ? [{
        avatarAttachmentId: person.avatarAttachmentId ?? null,
        avatarUrl: person.avatarImageUrl,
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
    if (!viewerIsMember && !viewer.isOrganizationAdmin) {
      return { access: 'limited', ...base }
    }
    return { access: 'full', ...base, project: mapProjectRecord(project), viewerIsMember }
  })
  return { rows: projects, data }
}

const currentTeamPeople = (
  prisma: PrismaClient,
  viewer: ProjectViewer,
  rosterDeps?: UoaRosterDeps,
) =>
  listLiveTeamPeopleWithNames(prisma, {
    organizationId: viewer.organizationId,
    teamId: viewer.teamId,
    userId: viewer.userId,
    ...(viewer.uoaIdentity ? { uoaIdentity: viewer.uoaIdentity } : {}),
  }, rosterDeps)

export const listProjectDirectory = async (
  prisma: PrismaClient, viewer: ProjectViewer, options: DirectoryOptions = {},
  rosterDeps?: UoaRosterDeps,
): Promise<ProjectDirectoryEntry[]> => {
  const teamPeople = await currentTeamPeople(prisma, viewer, rosterDeps)
  return (await readDirectory(prisma, viewer, teamPeople, options)).data
}

export const listProjectDirectoryPage = async (
  prisma: PrismaClient, viewer: ProjectViewer, query: PaginationParams = {}, rosterDeps?: UoaRosterDeps,
) => {
  const teamPeople = await currentTeamPeople(prisma, viewer, rosterDeps)
  const limit = resolvePageLimit(query.limit)
  const [total, result] = await prisma.$transaction((tx) => Promise.all([
    tx.project.count({ where: directoryWhere(viewer, {}) }),
    readDirectory(tx, viewer, teamPeople, { limit: limit + 1, page: query }),
  ]), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  const page = buildPage({ rows: result.rows, total, limit,
    direction: query.direction, hasCursor: Boolean(query.cursor) })
  const byId = new Map(result.data.map((entry) => [entry.id as string, entry]))
  return { meta: page.meta, data: page.data.map((row) => byId.get(row.id)!) }
}
