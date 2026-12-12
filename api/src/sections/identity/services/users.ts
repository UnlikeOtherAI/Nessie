import { randomUUID } from 'node:crypto'
import type { MemberRole, Prisma, PrismaClient, User } from '@prisma/client'
import { parseChannelId, parseUserId, type TeamMemberRecord } from '@nessie/schemas'
import { endStandingPoliciesForAuthorInTransaction } from '@nessie/team-admin'
import type { UserRecord } from '../contracts/users-presence.js'
import { assertNotLastOwner } from './organization-owner-lock.js'
import { revokeUserRefreshFamilies } from './refresh-session-management.js'
import {
  AUTH_LOCK_TRANSACTION_OPTIONS,
  lockUserSessions,
} from '../../../platform/auth-session.js'
import { resolveActiveStatus, type StatusWithRelations } from './user-statuses.js'
import { pausePrivateAgentsForDeactivatedOwner } from '../../../services/private-agent-lifecycle.js'

const mapUserRecord = (record: {
  avatarUrl: string | null
  avatarAttachmentId: string | null
  channelMembers: Array<{ channelId: string }>
  createdAt: Date
  displayName: string
  email: string
  id: string
  organizationMembers: Array<{ role: string; deactivatedAt?: Date | null }>
  statuses: StatusWithRelations[]
  updatedAt: Date
}): UserRecord => ({
  id: parseUserId(record.id),
  email: record.email,
  displayName: record.displayName,
  role: record.organizationMembers[0]?.role ?? 'member',
  deactivatedAt: record.organizationMembers[0]?.deactivatedAt?.toISOString() ?? null,
  channelIds: record.channelMembers.map((member) => parseChannelId(member.channelId)),
  activeStatus: resolveActiveStatus(record.statuses),
  avatarUrl: record.avatarUrl ?? undefined,
  avatarAttachmentId: record.avatarAttachmentId ?? undefined,
  createdAt: record.createdAt.toISOString(),
  updatedAt: record.updatedAt.toISOString(),
})

const sessionUserInclude = {
  organizationMembers: {
    orderBy: { createdAt: 'asc' },
    select: {
      organizationId: true,
      role: true,
    },
  },
  projectMembers: {
    orderBy: { createdAt: 'asc' },
    select: {
      projectId: true,
    },
  },
  teamMembers: {
    orderBy: { createdAt: 'asc' },
    select: {
      teamId: true,
    },
  },
} satisfies Prisma.UserInclude

export type SessionUserRecord = User & {
  organizationMembers: Array<{
    organizationId: string
    role: string
  }>
  projectMembers: Array<{
    projectId: string
  }>
  teamMembers: Array<{
    teamId: string
  }>
}

// Shared include so the list and single-member fetch hydrate identical
// UserRecord shapes (channels in-org, the in-org membership role + deactivation,
// and active status).
const buildOrganizationUserInclude = (organizationId: string) =>
  ({
    channelMembers: {
      where: { channel: { organizationId } },
      select: { channelId: true },
    },
    organizationMembers: {
      where: { organizationId },
      select: { role: true, deactivatedAt: true },
      take: 1,
    },
    statuses: {
      where: { organizationId },
      include: { schedules: true, rules: true },
      orderBy: { createdAt: 'asc' },
    },
  }) satisfies Prisma.UserInclude

export const listUsersForOrganization = async (
  prisma: PrismaClient,
  organizationId: string,
): Promise<UserRecord[]> => {
  const users = await prisma.user.findMany({
    where: { organizationMembers: { some: { organizationId } } },
    include: buildOrganizationUserInclude(organizationId),
    orderBy: { createdAt: 'asc' },
  })

  return users.map(mapUserRecord)
}

/**
 * The people directory as a non-owner reads it: enough to address a
 * colleague (open a DM, mention, search, pick), nothing that belongs to member
 * management. The record is rebuilt field by field so a field later added to
 * the owner record never reaches members by default.
 *
 * - Deactivated people are omitted, and `deactivatedAt` is never sent.
 * - `channelIds` is narrowed to channels the viewer is also in. The full list
 *   would disclose private channels and other people's DMs; the shared subset
 *   is what DM resolution and channel-participant lists need.
 */
export const toMemberDirectoryView = (
  users: readonly UserRecord[],
  viewerUserId: string,
): UserRecord[] => {
  const viewerChannelIds = new Set<string>(
    users.find((user) => user.id === viewerUserId)?.channelIds ?? [],
  )
  return users
    .filter((user) => !user.deactivatedAt)
    .map((user) => ({
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      channelIds: user.channelIds.filter((channelId) => viewerChannelIds.has(channelId)),
      activeStatus: user.activeStatus,
      avatarUrl: user.avatarUrl,
      avatarAttachmentId: user.avatarAttachmentId,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    }))
}

export class UoaIdentityMappingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UoaIdentityMappingError'
  }
}

/**
 * Product principals whose identity and active org membership UOA just
 * returned to this actor. Channel membership, status, and timestamps remain
 * Nessie-owned; profile fields and the org role come only from the live
 * directory. A local principal with no stable subject is an audited migration
 * problem and cannot be joined by email or name.
 */
export const listUoaUsersForOrganization = async (
  prisma: PrismaClient,
  organizationId: string,
  directoryMembers: readonly TeamMemberRecord[],
): Promise<UserRecord[]> => {
  const users = await prisma.user.findMany({
    where: { organizationMembers: { some: { organizationId } } },
    select: {
      channelMembers: {
        where: { channel: { organizationId } },
        select: { channelId: true },
      },
      createdAt: true,
      id: true,
      statuses: {
        where: { organizationId },
        include: { schedules: true, rules: true },
        orderBy: { createdAt: 'asc' },
      },
      uoaSub: true,
      updatedAt: true,
    },
    orderBy: { createdAt: 'asc' },
  })
  const unbound = users.filter((user) => user.uoaSub === null)
  if (unbound.length > 0) {
    throw new UoaIdentityMappingError(
      `${unbound.length} local principal(s) have no UOA subject in this bound organisation`,
    )
  }

  const directoryBySubject = new Map<string, TeamMemberRecord>()
  for (const member of directoryMembers) {
    if (directoryBySubject.has(member.uoaSub)) {
      throw new UoaIdentityMappingError(
        `UOA returned the subject ${member.uoaSub} more than once`,
      )
    }
    directoryBySubject.set(member.uoaSub, member)
  }
  return users.flatMap((user) => {
    const member = user.uoaSub ? directoryBySubject.get(user.uoaSub) : undefined
    // UOA no longer reports this local row as an active organisation member.
    // It must disappear from product selectors even while later slices retain
    // the local row for product history and authorization migration.
    if (!member) return []
    if (!member.email || !member.orgRole) {
      throw new UoaIdentityMappingError(
        `UOA returned an incomplete identity for subject ${member.uoaSub}`,
      )
    }
    return [{
      activeStatus: resolveActiveStatus(user.statuses),
      avatarUrl: member.avatarImageUrl,
      channelIds: user.channelMembers.map((entry) => parseChannelId(entry.channelId)),
      createdAt: user.createdAt.toISOString(),
      displayName: member.displayName ?? member.email,
      email: member.email,
      id: parseUserId(user.id),
      role: member.orgRole,
      updatedAt: user.updatedAt.toISOString(),
    }]
  })
}

export const getOrganizationUserRecord = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
): Promise<UserRecord | null> => {
  const user = await prisma.user.findFirst({
    where: { id: userId, organizationMembers: { some: { organizationId } } },
    include: buildOrganizationUserInclude(organizationId),
  })

  return user ? mapUserRecord(user) : null
}

export type MembershipSummary = {
  role: MemberRole
  deactivatedAt: Date | null
}

// Membership for one (org, user) pair — null when the user is not a member of
// the org, which lets routes 404 instead of mutating across tenants.
export const getOrganizationMembership = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
): Promise<MembershipSummary | null> =>
  prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: { role: true, deactivatedAt: true },
  })

export const updateOrganizationMemberRole = async (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string; role: MemberRole },
): Promise<void> => {
  await prisma.$transaction(async (transaction) => {
    // Demoting an owner could remove the last one — guard atomically under the
    // owner-row lock so concurrent demotions/deactivations can't both pass.
    if (input.role !== 'owner') {
      await assertNotLastOwner(transaction, input.organizationId, input.userId)
    }
    await transaction.organizationMember.update({
      where: {
        organizationId_userId: { organizationId: input.organizationId, userId: input.userId },
      },
      data: { role: input.role },
    })
    // An owner or admin outside a project edits its boards by their role
    // alone: demoted, the machine access they gave its triggers ends.
    await endStandingPoliciesForAuthorInTransaction(transaction, {
      organizationId: input.organizationId, userId: input.userId,
    })
  })
}

// Deactivation is reversible: keep the row + history, flip `deactivatedAt`, and
// on deactivate revoke the user's refresh tokens so the session cannot be
// renewed (the access token is rejected immediately in authenticateRequest).
// Refresh tokens are global per user, so this also ends sessions in any other
// org the user belongs to — acceptable for a security-sensitive action.
export const setOrganizationMemberDeactivated = async (
  prisma: PrismaClient,
  input: {
    actorUserId: string
    organizationId: string
    requestId: string
    userId: string
    deactivated: boolean
  },
): Promise<void> => {
  await prisma.$transaction(async (transaction) => {
    await lockUserSessions(transaction, input.userId)
    const membership = await transaction.organizationMember.findUnique({
      where: {
        organizationId_userId: {
          organizationId: input.organizationId,
          userId: input.userId,
        },
      },
      select: { deactivatedAt: true },
    })
    if (input.deactivated) {
      await assertNotLastOwner(transaction, input.organizationId, input.userId)
    }
    await transaction.organizationMember.update({
      where: {
        organizationId_userId: { organizationId: input.organizationId, userId: input.userId },
      },
      data: { deactivatedAt: input.deactivated ? new Date() : null },
    })
    if (input.deactivated && membership?.deactivatedAt === null) {
      await pausePrivateAgentsForDeactivatedOwner(transaction, input)
      // Machine access they gave any ticket trigger ends: its work runs as them.
      await endStandingPoliciesForAuthorInTransaction(transaction, {
        actor: { requestId: input.requestId, userId: input.actorUserId },
        deactivated: true,
        organizationId: input.organizationId,
        userId: input.userId,
      })
      // A PA presence is consent for this live organization member only. Keep
      // the invariant true at rest rather than merely excluding old rows while
      // assembling engagement candidates.
      await transaction.agentBinding.deleteMany({
        where: {
          principalUserId: input.userId,
          channel: { organizationId: input.organizationId },
        },
      })
    }

    if (input.deactivated) {
      await revokeUserRefreshFamilies(transaction, {
        userId: input.userId,
      })
      // Channel memberships and device tokens remain as audit/device history,
      // but an inactive member must not retain an in-app suppression target.
      await transaction.userPushSurfacePresence.deleteMany({
        where: { userId: input.userId },
      })
    }
  }, AUTH_LOCK_TRANSACTION_OPTIONS)
}

export const createUserForOrganization = async (
  prisma: PrismaClient,
  input: {
    channelIds?: string[]
    displayName: string
    email: string
    organizationId: string
    passwordHash?: string
    projectId: string
    role: MemberRole
    teamId: string
    avatarUrl?: string
    pronouns?: string
  },
): Promise<UserRecord> => {
  const normalizedEmail = input.email.trim().toLowerCase()

  const existingUser = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: { id: true },
  })

  if (existingUser) {
    throw new Error('USER_ALREADY_EXISTS')
  }

  // A new member is placed only in rooms a person can be added to: standard
  // rooms. Never a direct message or a system channel — somebody's Personal
  // Assistant DM, an agent's home, a mailbox's operations room — whose
  // membership is bootstrap-owned (`canModifyChannel` refuses all of them),
  // and whose one member a reply there treats as its whole audience
  // (`soleReaderOfChannel`). Without a request, the first such room.
  const requestedChannelIds = input.channelIds ?? []
  const channelIds = (
    await prisma.channel.findMany({
      where: {
        deletedAt: null,
        ...(requestedChannelIds.length > 0 ? { id: { in: requestedChannelIds } } : {}),
        organizationId: input.organizationId,
        systemChannelType: null,
        type: 'standard',
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
      ...(requestedChannelIds.length > 0 ? {} : { take: 1 }),
    })
  ).map((channel) => channel.id)

  const userId = parseUserId(randomUUID())

  const createdUser = await prisma.$transaction(async (transaction) => {
    const user = await transaction.user.create({
      data: {
        id: userId,
        email: normalizedEmail,
        displayName: input.displayName,
        passwordHash: input.passwordHash,
        avatarUrl: input.avatarUrl,
        pronouns: input.pronouns,
      },
      include: {
        channelMembers: {
          select: { channelId: true },
        },
        organizationMembers: {
          select: { role: true },
        },
        statuses: {
          include: { schedules: true, rules: true },
        },
      },
    })

    await transaction.organizationMember.create({
      data: {
        organizationId: input.organizationId,
        role: input.role,
        userId,
      },
    })

    await transaction.projectMember.create({
      data: {
        projectId: input.projectId,
        role: input.role,
        userId,
      },
    })

    await transaction.teamMember.create({
      data: {
        teamId: input.teamId,
        role: input.role,
        userId,
      },
    })

    if (channelIds.length > 0) {
      await transaction.channelMember.createMany({
        data: channelIds.map((channelId) => ({
          channelId,
          userId,
        })),
      })
    }

    return user
  })

  const hydratedUser = await prisma.user.findUniqueOrThrow({
    where: { id: createdUser.id },
    include: {
      channelMembers: {
        where: {
          channel: {
            organizationId: input.organizationId,
          },
        },
        select: { channelId: true },
      },
      organizationMembers: {
        where: { organizationId: input.organizationId },
        select: { role: true },
        take: 1,
      },
      statuses: {
        where: { organizationId: input.organizationId },
        include: { schedules: true, rules: true },
        orderBy: { createdAt: 'asc' },
      },
    },
  })

  return mapUserRecord(hydratedUser)
}

export const loadSessionUserByEmail = async (
  prisma: PrismaClient,
  email: string,
): Promise<SessionUserRecord | null> =>
  prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
    include: sessionUserInclude,
  })

export const loadSessionUserById = async (
  prisma: PrismaClient,
  userId: string,
): Promise<SessionUserRecord | null> =>
  prisma.user.findUnique({
    where: { id: userId },
    include: sessionUserInclude,
  })
