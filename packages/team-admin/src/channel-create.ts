import { Prisma, type PrismaClient } from '@prisma/client'
import { currentAdmittedTeamScope, TeamScopeError } from '@nessie/db'
import { freshTeamAuthority } from '@nessie/runtime'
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
/** Display label for the admitted Team's hidden standalone-channel Project. */
export const STANDALONE_CHANNEL_TEAM_NAME = 'Standalone channels'

/**
 * The caller named a team they have no standing in. Thrown rather than folded
 * into the `null` return, which already means "that team is not in this
 * organisation" — a refusal and a hierarchy violation are different answers and
 * the route owes them different statuses.
 */
export class ChannelTeamAccessError extends Error {}

/** Placement is admitted only in the original real Team, including for admins. */
const canPlaceChannelInTeam = async (
  _prisma: PrismaClient,
  input: {
    isOrganizationAdmin: boolean
    organizationId: string
    projectId: string
    teamId: string
    userId: string
  },
): Promise<boolean> => {
  const { scope } = await freshTeamAuthority()
  return scope.organizationId === input.organizationId && scope.teamId === input.teamId
    && scope.principalKind === 'user' && scope.principalId === input.userId
}

/**
 * The shared channels every Team starts with. They are seeded only
 * into a root that has never held a standard channel — archived rows count —
 * so deleting one is final: the root has held channels, and nothing re-seeds.
 */
export const DEFAULT_SHARED_CHANNEL_NAMES = ['general', 'random'] as const

const seedDefaultSharedChannels = async (
  transaction: Prisma.TransactionClient,
  root: { organizationId: string; projectId: string; teamId: string },
): Promise<void> => {
  // Public and memberless: every admitted Team member reaches a public channel,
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

/** Resolve the original Team's hidden Project inside its actual transaction. */
export const ensureSharedChannelRootInTransaction = async (
  transaction: Prisma.TransactionClient,
  organizationId: string,
): Promise<{ projectId: string; teamId: string }> => {
  const scope = currentAdmittedTeamScope()
  if (!scope || scope.organizationId !== organizationId) throw new TeamScopeError('The admitted real Team is required.')
  await transaction.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(
      hashtext(${scope.teamId}),
      hashtext('standalone_channel_team')
    )
  `)

  const project = await transaction.project.findFirst({
    where: { channelRoot: true, organizationId, teamId: scope.teamId, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  }) ?? await transaction.project.create({
    data: {
      channelRoot: true,
      name: STANDALONE_CHANNEL_PROJECT_NAME,
      organizationId,
      teamId: scope.teamId,
    },
    select: { id: true },
  })
  const everHeld = await transaction.channel.count({
    where: { projectId: project.id, type: 'standard' },
  })
  if (everHeld === 0) {
    await seedDefaultSharedChannels(transaction, {
      organizationId,
      projectId: project.id,
      teamId: scope.teamId,
    })
  }
  return { projectId: project.id, teamId: scope.teamId }
}

/** Revalidate the original caller's live management role. */
const resolveOrganizationAdmin = async (
  _prisma: PrismaClient,
  input: { isOrganizationAdmin?: boolean; organizationId: string; userId: string },
): Promise<boolean> => {
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== input.organizationId || authority.scope.principalKind !== 'user'
    || authority.scope.principalId !== input.userId) return false
  return isAdminRole(authority.organizationRole)
}

export class ChannelProjectAccessError extends ChannelTeamAccessError {}

const ensureStandaloneChannelTeam = async (
  prisma: PrismaClient,
  organizationId: string,
): Promise<{ projectId: string; teamId: string }> =>
  prisma.$transaction((transaction) =>
    ensureSharedChannelRootInTransaction(transaction, organizationId))

/**
 * Create a channel on behalf of a user, who becomes its owner.
 *
 * Shared by `POST /api/channels` and the personal assistant's `channel_create`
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
    teamId?: string
    userId: string
    visibility: 'public' | 'protected' | 'private'
  },
): Promise<ChannelRecord | null> => {
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== input.organizationId || authority.scope.principalKind !== 'user'
    || authority.scope.principalId !== input.userId
    || (input.teamId && authority.scope.teamId !== input.teamId)) return null
  const label = validateChannelLabel(input.label)
  const teamProject = input.scope === 'standalone'
    ? await ensureStandaloneChannelTeam(prisma, input.organizationId)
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

  // A standalone channel belongs to this original real Team's hidden root.
  // An explicit Project must also belong to that exact Team and be editable.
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
      userId: input.userId,
    }, teamProject.projectId))) {
      throw new ChannelProjectAccessError(
        'You are not a member of that project, so a channel cannot be created in it.',
      )
    }
    if (!(await canPlaceChannelInTeam(prisma, {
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
