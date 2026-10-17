import type { Prisma, PrismaClient } from '@prisma/client'
import { projectInTeamWhere } from '@nessie/db'
import type { ProjectRecord } from '@nessie/schemas'

import type { ProjectViewer } from './project-structure.js'
import { mapProjectRecord, projectCountsInclude } from './project-structure.js'

const projectInViewerTeamWhere = (viewer: ProjectViewer): Prisma.ProjectWhereInput => ({
  organizationId: viewer.organizationId,
  deletedAt: null,
  AND: [projectInTeamWhere(viewer.teamId)],
})

/**
 * Project entitlement, inside the selected team: an organisation owner or
 * admin reaches every project of the team; everybody else only the projects of
 * it they are an explicit `ProjectMember` of, whatever that row's role. There
 * is no "every project" answer: an admin's reach is the team's own list.
 *
 * This is the predicate behind `GET /api/projects`, the task list, the board
 * and the iterations routes, and — because every member of a project has equal
 * rights in it — `canModifyProject` too. It is here so the `project_list` tool
 * asks the same question rather than a second one that could answer
 * differently.
 */
export const listAccessibleProjectIds = async (
  prisma: Pick<PrismaClient, 'project'>,
  viewer: ProjectViewer,
): Promise<string[]> => {
  const projects = await prisma.project.findMany({
    where: {
      channelRoot: false,
      ...projectInViewerTeamWhere(viewer),
      ...(viewer.isOrganizationAdmin ? {} : { members: { some: { userId: viewer.userId } } }),
    },
    select: { id: true },
  })
  return projects.map((project) => project.id)
}

/** The reads the board-edit question needs, so it runs inside a transaction too. */
export type ProjectAccessReader = Pick<PrismaClient, 'organizationMember' | 'project' | 'projectMember'>

export const isProjectAccessibleToUser = async (
  prisma: ProjectAccessReader,
  viewer: ProjectViewer,
  projectId: string,
): Promise<boolean> => {
  // A soft-deleted project is gone for everybody, organisation admins included,
  // and so is another team's: every route that gates on this refuses either
  // with the read's own 404.
  const project = await prisma.project.count({
    where: {
      id: projectId,
      organizationId: viewer.organizationId,
      deletedAt: null,
      AND: [projectInTeamWhere(viewer.teamId)],
    },
  })
  if (project === 0) return false
  if (viewer.isOrganizationAdmin) return true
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
 * - `'none'` — no such project, soft-deleted, or another organisation's or
 *   team's.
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
  const project = await prisma.project.findUnique({
    where: {
      id: projectId,
      organizationId: viewer.organizationId,
      deletedAt: null,
      AND: [projectInTeamWhere(viewer.teamId)],
    },
    select: {
      visibility: true,
      members: { where: { userId: viewer.userId }, select: { id: true }, take: 1 },
    },
  })
  if (!project) return 'none'
  if (project.members.length > 0 || viewer.isOrganizationAdmin) return 'full'
  if (project.visibility === 'public') return 'full'
  return 'limited'
}

/** The list `GET /api/projects` returns, scoped by the entitlement above. */
export const listProjectsForUser = async (
  prisma: PrismaClient,
  viewer: ProjectViewer,
): Promise<ProjectRecord[]> => {
  const projects = await prisma.project.findMany({
    where: {
      channelRoot: false,
      ...projectInViewerTeamWhere(viewer),
      ...(viewer.isOrganizationAdmin
        ? {}
        : {
            OR: [
              { members: { some: { userId: viewer.userId } } },
              { visibility: 'public' },
            ],
          }),
    },
    include: projectCountsInclude,
    orderBy: { createdAt: 'asc' },
  })
  return projects.map(mapProjectRecord)
}
