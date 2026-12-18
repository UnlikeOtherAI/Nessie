import { Prisma, type PrismaClient } from '@prisma/client'
import { guestReachIncludesProject, isSelectedTeam, splitTeamScope, type TeamScope } from '@nessie/db'
import type { ChannelRecord } from '@nessie/schemas'

import { isAdminRole } from '@nessie/schemas'

import { channelTeamInclude, mapChannelRecord } from './channel-records.js'
import { canModifyProject } from './resource-authority.js'
import {
  ensureChannelSlugAvailable,
  loadChannelTeamProject,
  throwIfChannelSlugConflict,
  validateChannelLabel,
} from './channel-slugs.js'

const STANDALONE_CHANNEL_PROJECT_NAME = 'Standalone channels'
/**
 * The name that tells the root's own team apart from the other `systemManaged`
 * teams under the same project — the Personal Assistant's, the global agents',
 * an external product's (`ensureSystemTeam`). Migration
 * `20260914120000_default_shared_channels` wrote it into every backfilled root.
 */
export const STANDALONE_CHANNEL_TEAM_NAME = 'Standalone channels'

/**
 * The caller named a team they have no standing in. Thrown rather than folded
 * into the `null` return, which already means "that team is not in this
 * organisation" — a refusal and a hierarchy violation are different answers and
 * the route owes them different statuses.
 */
export class ChannelTeamAccessError extends Error {}

/**
 * Homes and shared channels belong to a team, and the one named is not a real
 * team of this organisation (or none was). Carries an HTTP status so the API's
 * error backstop answers 409 rather than 500.
 */
export class TeamHomeUnavailableError extends Error {
  override readonly name = 'TeamHomeUnavailableError'
  readonly statusCode = 409
  readonly code = 'TEAM_REQUIRED'

  constructor() {
    super('Select a team of this organisation first: shared channels and homes belong to a team.')
  }
}

/**
 * May this person place a channel in this team?
 *
 * A team is the unit people are members of, so an organisation membership is
 * not enough: without this, any member could drop a channel into a team they
 * are not in by naming its id in the request body. The arms, in the order they
 * are cheapest to justify:
 *
 * - a `systemManaged` team (the standalone channel root, the Personal
 *   Assistant's team) has no members by construction — it is one of the two
 *   exceptions `docs/standards/team-model.md` names, and the channels that land
 *   in it are system surfaces, not somebody else's team's rooms;
 * - a `TeamMember` row, the projection of UOA's own membership;
 * - a `ProjectMember` row on the team's project, which is how somebody working
 *   a project reaches its rooms;
 * - an organisation owner or admin.
 */
const canPlaceChannelInTeam = async (
  prisma: PrismaClient,
  input: {
    isOrganizationAdmin: boolean
    organizationId: string
    projectId: string
    teamId: string
    userId: string
  },
): Promise<boolean> => {
  const [team, teamMember, projectMember] = await Promise.all([
    prisma.team.findUnique({
      where: { id: input.teamId },
      select: { systemManaged: true },
    }),
    prisma.teamMember.findFirst({
      where: { teamId: input.teamId, userId: input.userId },
      select: { id: true },
    }),
    prisma.projectMember.findFirst({
      where: { projectId: input.projectId, userId: input.userId },
      select: { id: true },
    }),
  ])
  return (
    team?.systemManaged === true
    || teamMember !== null
    || projectMember !== null
    || input.isOrganizationAdmin
  )
}

/**
 * The shared channels every organisation starts with. They are seeded only
 * into a root that has never held a standard channel — archived rows count —
 * so deleting one is final: the root has held channels, and nothing re-seeds.
 */
export const DEFAULT_SHARED_CHANNEL_NAMES = ['general', 'random'] as const

const seedDefaultSharedChannels = async (
  transaction: Prisma.TransactionClient,
  root: { organizationId: string; projectId: string; teamId: string },
): Promise<void> => {
  // Public and memberless: every organisation member reaches a public channel,
  // and nobody in particular created these.
  await transaction.channel.createMany({
    data: DEFAULT_SHARED_CHANNEL_NAMES.map((name) => ({
      label: name,
      slug: name,
      organizationId: root.organizationId,
      projectId: root.projectId,
      teamId: root.teamId,
      visibility: 'public' as const,
    })),
  })
}

/**
 * Resolve-or-create one team's channel root: the `channelRoot` project with
 * `Project.teamId` set to that team, and its `systemManaged` team. It holds the
 * team's shared rooms, and its hidden system teams hold the team's direct
 * messages and homes (`ensureSystemTeam`), so none of them reach another team
 * (docs/standards/team-model.md → "The team is the data boundary"). The
 * default shared channels are seeded into a root that has never held a
 * standard channel. Serialised per team by an advisory lock; call it inside
 * the transaction that signs in to, switches to or creates the team.
 *
 * The project is resolved first and its team by name: the root also holds the
 * other system teams, so "any `systemManaged` team under the root" would hand
 * shared channels to the Personal Assistant's team.
 */
export const ensureSharedChannelRootInTransaction = async (
  transaction: Prisma.TransactionClient,
  input: { organizationId: string; teamId: string },
): Promise<{ projectId: string; teamId: string }> => {
  // An absent team never means "any team": Prisma reads `id: undefined` as no filter.
  if (!isSelectedTeam(input.teamId)) throw new TeamHomeUnavailableError()
  await transaction.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(
      hashtext(${input.teamId}),
      hashtext('standalone_channel_team')
    )
  `)
  const owner = await transaction.team.findFirst({
    where: {
      id: input.teamId,
      systemManaged: false,
      OR: [
        { project: { organizationId: input.organizationId } },
        { projects: { some: { organizationId: input.organizationId } } },
      ],
    },
    select: { id: true },
  })
  if (!owner) throw new TeamHomeUnavailableError()

  const project = await transaction.project.findFirst({
    where: { channelRoot: true, organizationId: input.organizationId, teamId: input.teamId },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  }) ?? await transaction.project.create({
    data: {
      channelRoot: true,
      name: STANDALONE_CHANNEL_PROJECT_NAME,
      organizationId: input.organizationId,
      teamId: input.teamId,
    },
    select: { id: true },
  })
  const team = await transaction.team.findFirst({
    where: {
      name: STANDALONE_CHANNEL_TEAM_NAME,
      projectId: project.id,
      systemManaged: true,
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  }) ?? await transaction.team.create({
    data: {
      name: STANDALONE_CHANNEL_TEAM_NAME,
      projectId: project.id,
      systemManaged: true,
    },
    select: { id: true },
  })

  // Shared rooms only: a mailbox's operations room in the root is not one.
  const everHeld = await transaction.channel.count({
    where: { projectId: project.id, systemChannelType: null, type: 'standard' },
  })
  if (everHeld === 0) {
    await seedDefaultSharedChannels(transaction, {
      organizationId: input.organizationId,
      projectId: project.id,
      teamId: team.id,
    })
  }
  return { projectId: project.id, teamId: team.id }
}

/**
 * The caller's verified organisation owner/admin standing when it has one
 * (`isAdminActor` on a REST request), otherwise the `OrganizationMember` row.
 */
const resolveOrganizationAdmin = async (
  prisma: PrismaClient,
  input: { isOrganizationAdmin?: boolean; organizationId: string; userId: string },
): Promise<boolean> => {
  if (input.isOrganizationAdmin !== undefined) return input.isOrganizationAdmin
  const orgMember = await prisma.organizationMember.findFirst({
    where: { organizationId: input.organizationId, userId: input.userId },
    select: { role: true },
  })
  return isAdminRole(orgMember?.role)
}

export class ChannelProjectAccessError extends ChannelTeamAccessError {}

const ensureStandaloneChannelTeam = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string },
): Promise<{ projectId: string; teamId: string } | null> => {
  try {
    return await prisma.$transaction((transaction) => ensureSharedChannelRootInTransaction(transaction, input))
  } catch (error) {
    if (error instanceof TeamHomeUnavailableError) return null
    throw error
  }
}

/**
 * Create a channel on behalf of a user, who becomes its owner.
 *
 * Shared by `POST /api/v1/messaging/channels` and the personal assistant's `channel_create`
 * tool: creating a channel by clicking and creating one by asking must be the
 * same operation, including the label validation, the scope-local slug
 * uniqueness, and the team/organization hierarchy check.
 */
export const createChannelForUser = async (
  prisma: PrismaClient,
  input: {
    /** See `ChannelModifier.isOrganizationAdmin`. */
    isOrganizationAdmin?: boolean
    label: string
    organizationId: string
    projectId?: string
    scope?: 'standalone'
    /**
     * The caller's selected team. A channel placed in a project goes only into
     * a project of this team; `teamId` below is where in it, never a way out.
     * A project guest passes their reach (`reachOf(tenant)`) and places a room
     * in one of their projects only, never a standalone one.
     */
    selectedTeamId: TeamScope
    teamId?: string
    userId: string
    visibility: 'public' | 'protected' | 'private'
  },
): Promise<ChannelRecord | null> => {
  const label = validateChannelLabel(input.label)
  const { teamId: selectedTeamId, reach } = splitTeamScope(input.selectedTeamId)
  if (reach && (input.scope === 'standalone' || !guestReachIncludesProject(reach, input.projectId))) return null
  // A team named in the request never replaces the selected one: another
  // team's id answers exactly as a missing team does.
  if (input.scope !== 'standalone' && input.teamId !== (reach?.teamId ?? selectedTeamId)) return null
  const teamProject = input.scope === 'standalone'
    ? await ensureStandaloneChannelTeam(prisma, {
      organizationId: input.organizationId, teamId: selectedTeamId,
    })
    : input.teamId
      ? await loadChannelTeamProject(prisma, {
          organizationId: input.organizationId,
          projectId: input.projectId ?? '',
          teamId: input.teamId,
        })
      : null
  if (!teamProject) {
    return null
  }

  // A standalone channel names no team — it lands in the selected team's
  // channel root, which every member of the team reaches. A team id arrives in
  // the request body, so it is the one that has to be earned.
  if (input.scope !== 'standalone') {
    const isOrganizationAdmin = await resolveOrganizationAdmin(prisma, input)
    // Adding a room to an existing project changes that project, so it takes
    // the project's own gate (`canModifyProject`: a member of it, or an
    // organisation owner or admin) — standing in the project's team is not
    // enough. The channel-root container is not a project anybody is in, so it
    // keeps the team rule alone.
    const project = await prisma.project.findUnique({
      where: { id: teamProject.projectId },
      select: { channelRoot: true },
    })
    if (project && !project.channelRoot && !(await canModifyProject(prisma, {
      isOrganizationAdmin,
      organizationId: input.organizationId,
      teamId: selectedTeamId,
      userId: input.userId,
      ...(reach ? { reach } : {}),
    }, teamProject.projectId))) {
      throw new ChannelProjectAccessError(
        'You are not a member of that project, so a channel cannot be created in it.',
      )
    }
    // A guest's standing in the team is their admission to it, asked of
    // UnlikeOtherAI on this request; they are in no team roster to look up.
    if (!reach && !(await canPlaceChannelInTeam(prisma, {
      isOrganizationAdmin,
      organizationId: input.organizationId,
      projectId: teamProject.projectId,
      teamId: teamProject.teamId,
      userId: input.userId,
    }))) {
      throw new ChannelTeamAccessError(
        'You are not a member of that team, so a channel cannot be created in it.',
      )
    }
  }

  await ensureChannelSlugAvailable(prisma, {
    projectId: teamProject.projectId,
    scope: input.scope === 'standalone' ? 'standalone' : 'project',
    slug: label.slug,
  })

  try {
    const channel = await prisma.channel.create({
      data: {
        label: label.label,
        slug: label.slug,
        organizationId: input.organizationId,
        projectId: teamProject.projectId,
        teamId: teamProject.teamId,
        visibility: input.visibility,
        members: {
          create: {
            userId: input.userId,
            role: 'owner',
          },
        },
      },
      include: channelTeamInclude,
    })
    return mapChannelRecord(prisma, channel, input.userId, {
      isOrganizationAdmin: input.isOrganizationAdmin,
    })
  } catch (error) {
    throwIfChannelSlugConflict(
      error,
      label.slug,
      input.scope === 'standalone' ? 'standalone' : 'project',
    )
    throw error
  }
}
