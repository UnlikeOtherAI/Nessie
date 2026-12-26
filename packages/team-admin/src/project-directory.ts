import { Prisma, type PrismaClient } from '@prisma/client'
import { projectInTeamWhere, teamScopeViewer } from '@nessie/db'
import type { EntitySearchGenerator, GeneratorQuery, SearchHit } from '@nessie/retrieval'
import { buildEntityPath, buildPage, decodeKeysetCursor, resolvePageLimit, parseProjectId, parseUserId,
  type PaginationParams, type ProjectDirectoryEntry } from '@nessie/schemas'
import { UoaRosterIdentityError } from './uoa-org-roster.js'
import type { UoaSessionIdentity } from '@nessie/schemas'
import type { LivePersonDisplayResolver } from './live-person-display.js'
import { hasNameQuery, matchNamedRows } from './name-search.js'
import {
  isMirroredUoaTeamMember,
  mapProjectRecord,
  mirroredUoaTeamWhere,
  projectMembershipWhere,
  projectViewerCountsInclude,
  type ProjectViewer,
} from './project-structure.js'

type DirectoryDisplay = { personDisplays?: LivePersonDisplayResolver; uoaIdentity?: UoaSessionIdentity }
type DirectoryOptions = { includeProtectedMatches?: boolean; limit?: number; query?: string } & DirectoryDisplay

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TITLE_MAX = 300

/**
 * The projects of the selected team this viewer may find. Non-members browse
 * public projects only; a protected project stays absent from the browse
 * directory, but an explicit search may reveal its limited card
 * (team-model.md: discoverable, not invisible). Members and admins see
 * everything in the team.
 */
const directoryWhere = (
  viewer: ProjectViewer,
  options: { includeProtected?: boolean; ids?: readonly string[] },
): Prisma.ProjectWhereInput => ({
  channelRoot: false,
  isSecurityProject: false,
  deletedAt: null,
  organizationId: viewer.organizationId,
  ...(viewer.isOrganizationAdmin
    ? {}
    : {
        OR: [
          { visibility: 'public' },
          projectMembershipWhere(viewer),
          ...(options.includeProtected ? [{ visibility: 'protected' as const }] : []),
        ],
      }),
  AND: [
    projectInTeamWhere(viewer.teamId, teamScopeViewer(viewer.userId, viewer.viewerIsGuest)),
    ...(options.ids ? [{ id: { in: [...options.ids] } }] : []),
  ],
})

const PROJECT_SEARCH_SELECT = {
  id: true, name: true, description: true, visibility: true, archivedAt: true, avatarEmoji: true,
  avatarAttachmentId: true, updatedAt: true,
} as const

/**
 * The projects whose name or description the query names, best first
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, T5). The
 * directory's own admission is the one query's `WHERE`; the shared name
 * matcher ranks the admitted rows, so a project the viewer may not find never
 * changes which come back, their order, or whether there are more.
 */
export const searchAdmittedProjects = async (
  prisma: PrismaClient,
  viewer: ProjectViewer,
  query: Pick<GeneratorQuery, 'text' | 'exactIds'>,
  take: number,
  options: { includeProtected: boolean; mode?: 'any' | 'all' } = { includeProtected: true },
) => {
  const exactIds = query.exactIds.filter((id) => UUID.test(id))
  if (!hasNameQuery({ text: query.text, exactIds })) return []
  const projects = await prisma.project.findMany({
    where: directoryWhere(viewer, options),
    select: {
      ...PROJECT_SEARCH_SELECT,
      members: { where: { userId: viewer.userId }, select: { userId: true } },
      teams: { where: mirroredUoaTeamWhere(viewer), select: { id: true }, take: 1 },
    },
  })
  return matchNamedRows(projects, { text: query.text, exactIds }, (project) => ({
    id: project.id,
    fields: [{ field: 'name', text: project.name }, { field: 'description', text: project.description }],
  }), take, options.mode ?? 'any')
}

/** Projects in the shared search: a limited card for a protected project the viewer is not in. */
export const createProjectSearchGenerator = (
  prisma: PrismaClient,
  authority: { isOrganizationAdmin: boolean },
): EntitySearchGenerator<'project'> => ({
  kind: 'project',
  authority: 'local',
  usesQueryVector: false,
  search: async ({ viewer, query, take }) => ({
    state: 'searched',
    hits: (await searchAdmittedProjects(prisma, { ...viewer, ...authority }, query, take))
      .map(({ row: project, exact, passage }): SearchHit<'project'> => {
        const full = authority.isOrganizationAdmin || project.members.length > 0 || project.teams.length > 0
        return {
          card: {
            ref: { kind: 'project', id: project.id },
            title: project.name.slice(0, TITLE_MAX),
            context: null,
            state: !full ? 'limited' : project.archivedAt ? 'archived' : null,
            updatedAt: project.updatedAt.toISOString(),
            // A public project opens for anyone in the team; a protected one only for its members.
            destination: full || project.visibility === 'public'
              ? buildEntityPath('project', { id: project.id })
              : null,
            visual: {
              type: 'project',
              avatarAttachmentId: full ? project.avatarAttachmentId : null,
              avatarEmoji: full ? project.avatarEmoji : null,
              visibility: project.visibility,
            },
          },
          passage,
          exact,
          basis: { projectId: project.id },
        }
      }),
  }),
})

const readDirectory = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  viewer: ProjectViewer,
  options: {
    /** Explicit search is the doorway through which a protected project is discoverable. */
    includeProtected?: boolean
    /** A search's admitted matches: only these. */
    ids?: readonly string[]
    limit?: number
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
        ...projectViewerCountsInclude(viewer.userId),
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
      || isMirroredUoaTeamMember(project, viewer)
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
    const viewerCanWrite = !project.archivedAt && (viewer.isOrganizationAdmin || viewerIsMember)
    return { access: 'full', ...base, project: mapProjectRecord(project, { viewerCanWrite }), viewerIsMember }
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

/**
 * The browse directory, or with a query the projects the shared name matcher
 * finds (`searchAdmittedProjects`), in its order: the one text matcher.
 */
export const listProjectDirectory = async (
  prisma: PrismaClient, viewer: ProjectViewer, options: DirectoryOptions = {},
): Promise<ProjectDirectoryEntry[]> => {
  const query = options.query?.trim()
  if (!query) {
    return hydrateDirectory(prisma, viewer, (await readDirectory(prisma, viewer, { limit: options.limit })).data,
      options)
  }
  const includeProtected = options.includeProtectedMatches ?? false
  // The directory lookup box is a picker the person narrows by typing, so every word stays required.
  const matches = await searchAdmittedProjects(prisma, viewer, { text: query, exactIds: [] },
    options.limit ?? Number.MAX_SAFE_INTEGER, { includeProtected, mode: 'all' })
  if (matches.length === 0) return []
  const order = matches.map(({ row }) => row.id)
  const { data } = await readDirectory(prisma, viewer, { includeProtected, ids: order })
  const byId = new Map(data.map((entry) => [entry.id as string, entry]))
  return hydrateDirectory(prisma, viewer, order.flatMap((id) => byId.get(id) ?? []), options)
}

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
