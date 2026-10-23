import { Prisma, type PrismaClient } from '@prisma/client'
import { projectInTeamWhere } from '@nessie/db'
import { buildPage, decodeKeysetCursor, resolvePageLimit, parseProjectId, parseUserId,
  type PaginationParams, type ProjectDirectoryEntry } from '@nessie/schemas'
import { UoaRosterIdentityError } from './uoa-org-roster.js'
import type { UoaSessionIdentity } from '@nessie/schemas'
import type { LivePersonDisplayResolver } from './live-person-display.js'
import { mapProjectRecord, projectCountsInclude, type ProjectViewer } from './project-structure.js'

type DirectoryDisplay = { personDisplays?: LivePersonDisplayResolver; uoaIdentity?: UoaSessionIdentity }
type DirectoryOptions = { includeProtectedMatches?: boolean; limit?: number; query?: string } & DirectoryDisplay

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
  const [projects, activeMembers] = await Promise.all([
    prisma.project.findMany({
      where: { AND: [directoryWhere(viewer, options), boundary] },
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
      orderBy: [{ createdAt: backward ? 'asc' : 'desc' }, { id: backward ? 'asc' : 'desc' }],
      ...(options.limit ? { take: options.limit } : {}),
    }),
    prisma.organization.findUnique({where:{id:viewer.organizationId},select:{externalOrgId:true}}),
  ])
  const active = activeMembers?.externalOrgId ? null : new Set((await prisma.organizationMember.findMany({
    where:{organizationId:viewer.organizationId,deactivatedAt:null},select:{userId:true},
  })).map(member => member.userId))
  const data = projects.map((project): ProjectDirectoryEntry => {
    const members = project.members
      .filter((member) => !active || active.has(member.userId))
      .map((member) => ({
        avatarAttachmentId: null,
        avatarUrl: null,
        displayName: null,
        userId: parseUserId(member.userId),
      }))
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

const hydrateDirectory = async (
  prisma: PrismaClient, viewer: ProjectViewer, entries: ProjectDirectoryEntry[], display: DirectoryDisplay,
): Promise<ProjectDirectoryEntry[]> => {
  const userIds = [...new Set(entries.flatMap(entry => entry.members.map(member => member.userId)))]
  if (!userIds.length) return entries
  if (!display.personDisplays) throw new UoaRosterIdentityError('The application identity display reader is unavailable.')
  const people = await display.personDisplays.resolve(prisma,{organizationId:viewer.organizationId,
    teamId:viewer.teamId,userIds,identity:display.uoaIdentity})
  const byId = new Map(people.map(person => [person.userId,person]))
  return entries.map(entry => ({...entry,members:entry.members.map(member => ({...member,
    displayName:byId.get(member.userId)?.displayName ?? null,
    avatarUrl:byId.get(member.userId)?.avatarUrl ?? null,
    avatarAttachmentId:byId.get(member.userId)?.avatarAttachmentId ?? null,
  }))}))
}

export const listProjectDirectory = async (
  prisma: PrismaClient, viewer: ProjectViewer, options: DirectoryOptions = {},
): Promise<ProjectDirectoryEntry[]> => hydrateDirectory(prisma,viewer,(await readDirectory(prisma,viewer,
  options)).data,options)

export const listProjectDirectoryPage = async (
  prisma: PrismaClient, viewer: ProjectViewer, query: PaginationParams = {}, display: DirectoryDisplay = {},
) => {
  const limit = resolvePageLimit(query.limit)
  const [total, result] = await prisma.$transaction((tx) => Promise.all([
    tx.project.count({ where: directoryWhere(viewer, {}) }),
    readDirectory(tx, viewer, { limit: limit + 1, page: query }),
  ]), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  const page = buildPage({ rows: result.rows, total, limit,
    direction: query.direction, hasCursor: Boolean(query.cursor) })
  const byId = new Map(result.data.map((entry) => [entry.id as string, entry]))
  const data = page.data.flatMap(row => {const entry=byId.get(row.id);return entry?[entry]:[]})
  return {meta:page.meta,data:await hydrateDirectory(prisma,viewer,data,display)}
}
