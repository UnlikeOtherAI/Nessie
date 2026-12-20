import type { Prisma, PrismaClient } from '@prisma/client'
import { projectContentReadLevel, type LiveEntitlements } from '@nessie/runtime'
import { notGuestWhere, projectInTeamWhere } from '@nessie/db'
import {
  isAdminRole,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type ProjectRecord,
  type TeamRecord,
} from '@nessie/schemas'

import { seedDefaultBoard } from './board-structure.js'
import {
  createTeamEnvironmentInTransaction,
  projectOrganizationIntoTeam,
} from './organization-wide-teams.js'

/**
 * Project and team structure: the reads that resolve a name to an id, and the
 * writes that create one.
 *
 * `POST /api/v1/tasks/projects` and `POST /api/v1/identity/teams` wrote their logic inline in the
 * route, so the Agent Designer had nothing to call — the worker cannot import
 * `api/src/services/*`. Rather than copy the board-column seeding and the owner
 * membership row into a second place, the operations live here and the routes
 * call them, exactly as channel/agent/trigger creation already do.
 *
 * Active organisation members may create projects in their teams with full
 * team membership. `createProjectForUser` checks placement itself (an
 * organisation owner or admin may place one in any team). Creating a team is
 * still an organisation-owner operation: `POST /api/v1/identity/teams` gates with
 * `requireOrgAdmin` and `team_create` with `requireOrganizationAdminMember`, deliberately
 * outside `createTeamForUser` because bootstrap and team provisioning create
 * rows with no acting owner at all, so a new caller must state its own
 * authorization rather than inherit one silently.
 */

// The columns every project starts with. Historically in `api/src/services/board.ts`;
// it lives here because project creation is now shared with the worker and a
// project created from chat must get the same board a clicked one gets.
export const projectCountsInclude = {
  _count: {
    select: {
      members: true,
      channels: true,
      teams: true,
    },
  },
  team: { select: { id: true } },
} as const

export type ProjectWithCounts = {
  archivedAt?: Date | null
  id: string
  name: string
  avatarEmoji: string | null
  avatarAttachmentId: string | null
  description?: string | null
  visibility: string
  organizationId: string
  createdAt: Date
  _count?: { members: number; channels: number; teams: number }
  members?: { userId: string; role: string }[]
  channels?: { id: string }[]
  teams?: { id: string }[]
  team: { id: string } | null
}

export const mapProjectRecord = (project: ProjectWithCounts): ProjectRecord => ({
  archivedAt: project.archivedAt?.toISOString() ?? null,
  id: parseProjectId(project.id),
  name: project.name,
  avatarEmoji: project.avatarEmoji,
  avatarAttachmentId: project.avatarAttachmentId,
  description: project.description ?? null,
  organizationId: parseOrganizationId(project.organizationId),
  teamId: project.team ? parseTeamId(project.team.id) : undefined,
  visibility: project.visibility as ProjectRecord['visibility'],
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
}

/** A live project of the viewer's organisation, in the viewer's selected team. */
const projectInViewerTeamWhere = (viewer: ProjectViewer): Prisma.ProjectWhereInput => ({
  organizationId: viewer.organizationId,
  deletedAt: null,
  AND: [projectInTeamWhere(viewer.teamId, viewer.userId)],
})

/** The team a project is in; one implementation, in `@nessie/db`. */
export { isTeamGuest, notGuestWhere, projectInTeamWhere, projectOwningTeamId } from '@nessie/db'

/**
 * Project entitlement, inside the selected team: an organisation owner or
 * admin reaches every project of the team; everybody else only the projects of
 * it they are an explicit `ProjectMember` of, whatever that row's role. There
 * is no "every project" answer: an admin's reach is the team's own list.
 *
 * This is the predicate behind `GET /api/v1/tasks/projects`, the task list, the board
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
      isSecurityProject: false,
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
        : { members: { some: { userId: viewer.userId } } }),
      AND: [projectInTeamWhere(viewer.teamId, viewer.userId)],
    },
  })
  return project > 0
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
      AND: [projectInTeamWhere(viewer.teamId, viewer.userId)],
    },
    select: {
      isSecurityProject: true,
      visibility: true,
      members: { where: { userId: viewer.userId }, select: { id: true }, take: 1 },
    },
  })
  if (!project) return 'none'
  const isMember = project.members.length > 0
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

/**
 * Every live project in the selected team, shaped by who is asking
 * (`ProjectDirectoryEntrySchema`). Any active organisation member may read it:
 * a person outside a project learns its name, description and members and
 * nothing else, so they know who to ask; a member of it, or an organisation
 * owner or admin, gets the full record too.
 *
 * The limited row is built field by field rather than by deleting keys from the
 * full one, so a field added to the project read can never reach an outsider by
 * default. Only active organisation members are listed as members.
 */
export { listTeamsForOrganization } from './team-directory.js'

export class ProjectValidationError extends Error {}

/** The one channel every new project starts with. */
export const PROJECT_DEFAULT_CHANNEL_NAME = 'general'

const requireName = (value: string | null | undefined, what: string): string => {
  const name = value?.trim()
  if (!name) {
    throw new ProjectValidationError(`${what} name is required`)
  }
  return name
}

/**
 * Create a project owned by the acting user.
 *
 * The membership is deliberately a single row — the person who asked for it,
 * role `owner`. A project is not announced to the organisation and no other
 * member is added: an org owner can read every project by entitlement, but the
 * *audience* of what lands inside it starts as one person.
 */
export const createProjectForUser = async (
  prisma: PrismaClient,
  input: {
    name: string
    organizationId: string
    /** The caller's selected team: a project is created only in it. */
    selectedTeamId: string
    teamId: string
    userId: string
    visibility?: 'public' | 'protected'
    /**
     * The caller's live authority. Required in an organisation bound to
     * UnlikeOtherAI, which owns its membership and keeps no local
     * `OrganizationMember` or `TeamMember` row (team-principal.ts); without
     * it a bound organisation refuses every creator. Asked only then.
     */
    resolveLiveEntitlements?: () => Promise<LiveEntitlements>
  },
): Promise<ProjectRecord> => {
  const name = requireName(input.name, 'Project')
  const visibility = input.visibility ?? 'public'
  // Placing a project in another team is a team switch first; a named sibling
  // team is answered exactly as a missing one.
  if (input.teamId !== input.selectedTeamId) {
    throw new ProjectValidationError('Team not found in this organization')
  }
  // The legacy Team.projectId still exists for rows that have not passed the
  // audited inversion backfill. It establishes the team's tenant here; this
  // write itself uses the canonical Project.teamId relation.
  const team = await prisma.team.findFirst({
    where: { id: input.teamId, project: { organizationId: input.organizationId }, ...notGuestWhere(input.userId) },
    select: { id: true },
  })
  if (!team) throw new ProjectValidationError('Team not found in this organization')
  const [teamMember, organizationMember] = await Promise.all([
    prisma.teamMember.findUnique({
      where: { teamId_userId: { teamId: team.id, userId: input.userId } },
      select: { id: true },
    }),
    prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } },
      select: { deactivatedAt: true, role: true },
    }),
  ])
  const locallyAllowed = Boolean(organizationMember && !organizationMember.deactivatedAt
    && (teamMember || organizationMember.role === 'owner' || organizationMember.role === 'admin'))
  if (!locallyAllowed) {
    // A bound organisation keeps no local membership rows for people who joined
    // after UnlikeOtherAI became its membership authority (team-principal.ts), so
    // their right to create a project is UnlikeOtherAI's live answer: any member
    // of the organisation, in a team they are in, or any team as owner or admin
    // (resource-authority.ts rule 1). Asked only when no local row allows it.
    const organization = await prisma.organization.findUnique({
      where: { id: input.organizationId }, select: { externalOrgId: true },
    })
    const live = organization?.externalOrgId ? await input.resolveLiveEntitlements?.() : undefined
    const liveAllowed = live?.kind === 'uoa'
      && live.organizationId === input.organizationId
      && live.userId === input.userId
      && (live.teamIds.includes(team.id) || isAdminRole(live.organizationRole))
    if (!liveAllowed) throw new ProjectValidationError('You are not allowed to create a project in that team')
  }
  const project = await prisma.$transaction((tx) => createProjectInTransaction(tx, {
    name, organizationId: input.organizationId, teamId: team.id, visibility, memberUserIds: [input.userId],
  }))
  return mapProjectRecord(project)
}

/**
 * The project write itself, in the caller's transaction, for a caller that has
 * already decided who may create it: `createProjectForUser` above, and a
 * team's starting set (`team-starting-set.ts`). The first member is its owner.
 */
export const createProjectInTransaction = async (
  tx: Prisma.TransactionClient,
  input: {
    name: string
    organizationId: string
    teamId: string
    visibility: 'public' | 'protected'
    isSecurityProject?: boolean
    memberUserIds: readonly string[]
    /** Every project gets its own `#general` unless its creator says otherwise. */
    withGeneralChannel?: boolean
  },
): Promise<ProjectWithCounts> => {
  const created = await tx.project.create({
    data: {
      name: input.name,
      organizationId: input.organizationId,
      teamId: input.teamId,
      visibility: input.visibility,
      ...(input.isSecurityProject ? { isSecurityProject: true } : {}),
      members: { create: input.memberUserIds.map((userId, index) => ({
        userId, role: index === 0 ? 'owner' as const : 'member' as const,
      })) },
      // A project starts with its own #general and nothing else. Memberless and
      // public like every seeded channel, and in the project's own team — never
      // the team's channel root.
      ...(input.withGeneralChannel === false ? {} : {
        channels: {
          create: {
            label: PROJECT_DEFAULT_CHANNEL_NAME,
            slug: PROJECT_DEFAULT_CHANNEL_NAME,
            organizationId: input.organizationId,
            teamId: input.teamId,
            visibility: input.isSecurityProject ? ('protected' as const) : ('public' as const),
            ...(input.isSecurityProject && input.memberUserIds[0]
              ? { members: { create: [{ userId: input.memberUserIds[0], role: 'owner' as const }] } }
              : {}),
          },
        },
      }),
    },
    include: projectCountsInclude,
  })
  // Its first board, with that board's ticket types, in the same
  // transaction: no project is committed without a board, and no board
  // without its types.
  await seedDefaultBoard(tx, created)
  return created
}

/**
 * A team may not be born locally inside an organisation UOA binds.
 *
 * `docs/standards/team-model.md`: "A team IS a UOA team. Not a copy of one, not
 * a container for one." A locally created `Team` there is a level of the org
 * hierarchy UOA has never heard of, carrying local `TeamMember` rows nothing
 * upstream authorized (2026-09-05 API review, FO2-3). `relayRoute` names the
 * door that does tell UOA, so the refusal can say where to go instead.
 */
export class UoaBoundOrganizationError extends Error {
  constructor(readonly relayRoute: string) {
    super(
      'This organisation is managed by UnlikeOtherAI, which owns its teams. '
      + `Create the team through ${relayRoute} so UnlikeOtherAI is told about it.`,
    )
    this.name = 'UoaBoundOrganizationError'
  }
}

/**
 * Create a team inside a project, owned by the acting user.
 *
 * Returns null when the project is not a real, non-container project of this
 * organisation — the same `404 Project not found` the route emits, and the same
 * refusal for a cross-organisation `projectId`. Throws
 * `UoaBoundOrganizationError` when the organisation is UOA-bound: the local
 * `Team` row is the same thing as a UOA team, so it has to be created upstream.
 */
export const createTeamForUser = async (
  prisma: PrismaClient,
  input: {
    name: string
    organizationId: string
    /**
     * An organisation-wide team (docs/standards/team-model.md): everyone in the
     * organisation is in it. Only an organisation owner or admin makes one,
     * and it is built with its own project, like an identity-provider team,
     * so `projectId` is not read for it.
     */
    organizationWide?: boolean
    projectId?: string
    userId: string
  },
): Promise<TeamRecord | null> => {
  const name = requireName(input.name, 'Team')
  const organization = await prisma.organization.findUnique({
    where: { id: input.organizationId },
    select: { externalOrgId: true },
  })
  if (organization?.externalOrgId) {
    throw new UoaBoundOrganizationError('POST /api/v1/identity/teams/teams')
  }
  if (input.organizationWide) {
    const creator = await prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } },
      select: { deactivatedAt: true, role: true },
    })
    // Answered as the invalid input it is, never as a separate refusal.
    if (!creator || creator.deactivatedAt || !isAdminRole(creator.role)) {
      throw new ProjectValidationError('organizationWide is not allowed')
    }
    const created = await prisma.$transaction(async (tx) => {
      const environment = await createTeamEnvironmentInTransaction(tx, {
        name,
        organizationId: input.organizationId,
        organizationWide: true,
      })
      await projectOrganizationIntoTeam(tx, {
        organizationId: input.organizationId,
        teamId: environment.teamId,
      })
      return tx.team.findUniqueOrThrow({ where: { id: environment.teamId } })
    })
    return {
      callProvider: created.callProvider as TeamRecord['callProvider'],
      createdAt: created.createdAt.toISOString(),
      id: parseTeamId(created.id),
      name: requireName(created.name, 'Local team'),
      organizationWide: true,
      projectId: parseProjectId(created.projectId),
    }
  }
  if (!input.projectId) return null
  const project = await prisma.project.findFirst({
    where: {
      channelRoot: false,
      id: input.projectId,
      organizationId: input.organizationId,
    },
    select: { id: true },
  })
  if (!project) return null

  const team = await prisma.team.create({
    data: {
      name,
      projectId: project.id,
      members: { create: { userId: input.userId, role: 'owner' } },
    },
  })
  return {
    callProvider: team.callProvider as TeamRecord['callProvider'],
    createdAt: team.createdAt.toISOString(),
    id: parseTeamId(team.id),
    name: requireName(team.name, 'Local team'),
    projectId: parseProjectId(team.projectId),
  }
}
