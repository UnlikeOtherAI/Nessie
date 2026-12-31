import type { Prisma, PrismaClient } from '@prisma/client'
import { projectContentReadLevel } from '@nessie/runtime'
import { NO_SELECTED_TEAM_ID, notGuestWhere, projectInTeamWhere, teamScopeViewer } from '@nessie/db'
import {
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type ProjectRecord,
} from '@nessie/schemas'

// The columns every project starts with. Historically in `api/src/services/board.ts`;
// it lives here because project creation is now shared with the worker and a
// project created from chat must get the same board a clicked one gets.
const projectBaseCountsInclude = {
  _count: {
    select: {
      members: true,
      channels: true,
      teams: true,
    },
  },
  team: { select: { id: true } },
} as const

export const projectCountsInclude = {
  ...projectBaseCountsInclude,
  teams: {
    where: { externalTeamId: { not: null } },
    select: { id: true, externalTeamId: true },
    take: 1,
  },
} as const

export type ProjectWithCounts = {
  archivedAt?: Date | null
  id: string
  name: string
  avatarEmoji: string | null
  avatarAttachmentId: string | null
  abbreviation?: string
  description?: string | null
  visibility: string
  organizationId: string
  createdAt: Date
  _count?: { members: number; channels: number; teams: number }
  members?: { userId: string; role: string }[]
  channels?: { id: string }[]
  teams?: { id: string; externalTeamId?: string | null }[]
  team: { id: string } | null
}

export const mapProjectRecord = (
  project: ProjectWithCounts,
  options?: { viewerCanManageArchive: boolean },
): ProjectRecord => ({
  archivedAt: project.archivedAt?.toISOString() ?? null,
  id: parseProjectId(project.id),
  name: project.name,
  avatarEmoji: project.avatarEmoji,
  avatarAttachmentId: project.avatarAttachmentId,
  abbreviation: project.abbreviation,
  description: project.description ?? null,
  organizationId: parseOrganizationId(project.organizationId),
  teamId: project.team ? parseTeamId(project.team.id) : undefined,
  visibility: project.visibility as ProjectRecord['visibility'],
  ...(project.teams !== undefined
    ? { membershipManagedBySso: project.teams.some((team) => Boolean(team.externalTeamId)) }
    : {}),
  // List, directory and single-project refreshes replace each other's rows.
  ...(options ? {
    viewerCanManageArchive: options.viewerCanManageArchive,
    viewerCanWrite: options.viewerCanManageArchive && !project.archivedAt,
  } : {}),
  memberCount: project._count?.members ?? project.members?.length ?? 0,
  teamCount: project.team ? 1 : (project._count?.teams ?? project.teams?.length ?? 0),
  channelCount: project._count?.channels ?? project.channels?.length ?? 0,
  createdAt: project.createdAt.toISOString(),
})

/**
 * Who is asking about a project. `isOrganizationAdmin` is an organisation owner
 * **or** admin (`isAdminRole` / `isAdminActor`), resolved by the caller from the
 * live membership row — the pair `docs/standards/team-model.md` names as the
 * only people who reach a project they are not a member of.
 *
 * `teamId` is the selected team (`tenant.teamId` on a request, the run's team
 * for an agent). Every predicate here checks it before visibility, membership
 * or the admin arm: a project of another team is answered exactly as a missing
 * one, for an organisation admin too (team-model.md → "The team is the data
 * boundary").
 */
export type ProjectViewer = {
  isOrganizationAdmin: boolean
  organizationId: string
  teamId: string
  userId: string
  /** Live-checked in the current request (`false` elides nested `guest_setups` subqueries). */
  viewerIsGuest?: boolean
  /**
   * The security projects whose membership and live identity check this request
   * has already passed, for the one ticket it is about. Absent, a ticket read
   * leaves every security project out.
   */
  securityProjectIds?: string[]
}

/**
 * A team bound to UnlikeOtherAI (`externalTeamId !== null`) whose selected-team
 * viewer is a non-guest member. Its anchor project (`Team.projectId`) mirrors
 * that team's membership — local `ProjectMember` writes are refused on it.
 * Guests (`guestSetups`) still require explicit `ProjectMember` rows.
 */
export const mirroredUoaTeamWhere = (
  viewer: Pick<ProjectViewer, 'teamId' | 'userId'>,
): Prisma.TeamWhereInput => ({
  id: viewer.teamId || NO_SELECTED_TEAM_ID,
  externalTeamId: { not: null },
  ...notGuestWhere(viewer.userId),
})

/**
 * Whether `viewer` is a member of a project: either an explicit `ProjectMember`
 * row, or a non-guest member of the UnlikeOtherAI-bound team that the project
 * mirrors (`Team.projectId -> Project`).
 *
 * Security projects (`isSecurityProject: true`) and guests ALWAYS require an
 * explicit `ProjectMember` row.
 */
export const projectMembershipWhere = (
  viewer: Pick<ProjectViewer, 'teamId' | 'userId'>,
): Prisma.ProjectWhereInput => ({
  OR: [
    { members: { some: { userId: viewer.userId } } },
    { isSecurityProject: false, teams: { some: mirroredUoaTeamWhere(viewer) } },
  ],
})

/** Prisma `teams` select fragment to evaluate both SSO-managed flag and mirrored membership. */
export const mirroredUoaTeamSelect = (userId: string) => ({
  where: { externalTeamId: { not: null } },
  select: {
    id: true,
    externalTeamId: true,
    // `GuestSetup` is keyed by (teamId, userId); it has no `id` column.
    guestSetups: { where: { userId }, select: { userId: true }, take: 1 },
  },
}) as const

export const projectViewerCountsInclude = (userId: string) => ({
  ...projectBaseCountsInclude,
  teams: mirroredUoaTeamSelect(userId),
})

export const isMirroredUoaTeamMember = (
  project: {
    isSecurityProject?: boolean
    teams?: readonly { id: string; externalTeamId: string | null; guestSetups?: readonly { userId: string }[] }[]
  },
  viewer: Pick<ProjectViewer, 'teamId'>,
): boolean => {
  if (project.isSecurityProject) return false
  const selectedTeamId = viewer.teamId || NO_SELECTED_TEAM_ID
  return (project.teams ?? []).some(
    (team) => team.id === selectedTeamId && Boolean(team.externalTeamId) && (team.guestSetups?.length ?? 0) === 0,
  )
}

/** A live project of the viewer's organisation, in the viewer's selected team. */
const projectInViewerTeamWhere = (viewer: ProjectViewer): Prisma.ProjectWhereInput => ({
  organizationId: viewer.organizationId,
  deletedAt: null,
  AND: [projectInTeamWhere(viewer.teamId, teamScopeViewer(viewer.userId, viewer.viewerIsGuest))],
})

/**
 * Project entitlement, inside the selected team: an organisation owner or
 * admin reaches every project of the team; everybody else reaches projects they
 * are an explicit `ProjectMember` of or the anchor project mirroring their
 * selected UOA-bound team (non-guests only, never security projects).
 */
export const listAccessibleProjectIds = async (
  prisma: Pick<PrismaClient, 'project'>,
  viewer: ProjectViewer,
): Promise<string[]> => {
  const projects = await prisma.project.findMany({
    where: {
      channelRoot: false,
      isSecurityProject: false,
      ...projectInViewerTeamWhere(viewer),
      ...(viewer.isOrganizationAdmin ? {} : projectMembershipWhere(viewer)),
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
  options: { activeOnly?: boolean } = {},
): Promise<boolean> => {
  // A soft-deleted project is gone for everybody, organisation admins included,
  // and so is another team's: every route that gates on this refuses either
  // with the read's own 404.
  const project = await prisma.project.count({
    where: {
      id: projectId,
      organizationId: viewer.organizationId,
      deletedAt: null,
      ...(options.activeOnly ? { archivedAt: null } : {}),
      ...(viewer.isOrganizationAdmin
        ? { OR: [{ isSecurityProject: false }, { members: { some: { userId: viewer.userId } } }] }
        : projectMembershipWhere(viewer)),
      AND: [projectInTeamWhere(viewer.teamId, teamScopeViewer(viewer.userId, viewer.viewerIsGuest))],
    },
  })
  return project > 0
}

/**
 * Resolve how a viewer may read ONE project — the question a direct URL asks,
 * which is different from what the browse listing shows.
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
      AND: [projectInTeamWhere(viewer.teamId, teamScopeViewer(viewer.userId, viewer.viewerIsGuest))],
    },
    select: {
      isSecurityProject: true,
      visibility: true,
      members: { where: { userId: viewer.userId }, select: { id: true }, take: 1 },
      teams: { where: mirroredUoaTeamWhere(viewer), select: { id: true }, take: 1 },
    },
  })
  if (!project) return 'none'
  const isMember = project.members.length > 0 || (!project.isSecurityProject && project.teams.length > 0)
  if (project.isSecurityProject && !isMember) return 'none'
  return projectContentReadLevel({
    visibility: project.visibility,
    isMember,
    isOrganizationAdmin: project.isSecurityProject ? false : viewer.isOrganizationAdmin,
  })
}

/** The list `GET /api/v1/tasks/projects` returns, scoped by the entitlement above. */
export const listProjectsForUser = async (
  prisma: PrismaClient,
  viewer: ProjectViewer,
): Promise<ProjectRecord[]> => {
  const projects = await prisma.project.findMany({
    where: {
      channelRoot: false,
      isSecurityProject: false,
      ...projectInViewerTeamWhere(viewer),
      ...(viewer.isOrganizationAdmin
        ? {}
        : {
            OR: [
              projectMembershipWhere(viewer),
              { visibility: 'public' },
            ],
          }),
    },
    include: {
      ...projectViewerCountsInclude(viewer.userId),
      members: { where: { userId: viewer.userId }, select: { userId: true, role: true }, take: 1 },
    },
    orderBy: { createdAt: 'asc' },
  })
  return projects.map((project) => {
    const viewerIsMember = (project.members?.length ?? 0) > 0 || isMirroredUoaTeamMember(project, viewer)
    return mapProjectRecord(project, { viewerCanManageArchive: viewer.isOrganizationAdmin || viewerIsMember })
  })
}
