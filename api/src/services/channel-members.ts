import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere, projectInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import { actorHumanAssuranceResolver } from '@nessie/runtime'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import {
  canModifyChannel,
  isGroupDm,
  listLiveTeamPeople,
  loadTeamProjectScope,
  type LiveTeamPerson,
} from '@nessie/team-admin'

import { recordAuditEventInTransaction } from './audit.js'
import { admitChannelMember, pendingRequestWhere } from './channel-access-requests.js'

/**
 * Changing who is in a channel is a disclosure decision, so it takes the same
 * gate renaming and archiving take: `canModifyChannel` — any member of the
 * channel, or an organisation owner or admin on a standard non-system non-DM
 * channel. Every member of a channel has equal rights in it
 * (`docs/standards/team-model.md`), so a member may hand a colleague the
 * channel's history exactly as they may rename it; somebody outside the channel
 * may do neither unless they administer the organisation.
 *
 * The decision lives here rather than in the route because the same rule has to
 * hold for every caller of these two writes, and because the audit row that
 * records it belongs beside the mutation.
 */
export type ChannelMemberChange =
  | { kind: 'changed' }
  | { kind: 'channel_not_found' }
  | { kind: 'system_managed' }
  | { kind: 'dm_members_fixed' }
  | { kind: 'forbidden' }
  | { kind: 'target_not_in_organization' }
  /** A guest of the team joins rooms of their projects only (docs/standards/project-guests.md). */
  | { kind: 'guest_outside_project' }

type MemberChangeChannel = {
  // Whether the actor holds a `ChannelMember` row — what makes leaving legal.
  actorIsMember: boolean
  // Whether the actor can see the channel at all. A refusal to somebody who
  // cannot is a 404, so a private channel's existence is not disclosed by the
  // status code.
  actorCanSee: boolean
  systemChannelType: string | null
  dashboardId: string | null
  type: string
}

const loadChannelForMemberChange = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  channelId: string,
): Promise<MemberChangeChannel | null> => {
  const channel = await prisma.channel.findFirst({
    where: { id: channelId, organizationId: actorContext.tenant.organizationId, deletedAt: null,
      AND: [channelInTeamWhere(selectedTeamIdOf(actorContext.tenant), teamViewerOf(actorContext)), {
        OR: [{ systemChannelType: null }, { systemChannelType: { not: 'client_channel' } }],
      }],
    },
    select: {
      systemChannelType: true,
      dashboardId: true,
      type: true,
      visibility: true,
      dmKey: true,
      members: {
        where: { userId: actorContext.actor.actorId },
        select: { id: true },
        take: 1,
      },
    },
  })
  if (!channel) return null
  const actorIsMember = channel.members.length > 0
  const isStandardNonDm =
    channel.type === 'standard'
    && channel.systemChannelType === null
    && !isGroupDm(channel)
  return {
    actorIsMember,
    actorCanSee:
      actorIsMember
      || channel.visibility === 'public'
      || (isStandardNonDm && isAdminActor(actorContext)),
    systemChannelType: channel.systemChannelType,
    dashboardId: channel.dashboardId,
    type: channel.type,
  }
}

// The refusals both membership writes share, in the order the surface states
// them: unreachable channel, bootstrap-owned system conversation, fixed DM pair.
// Reachability is decided first: somebody who cannot see the channel gets the
// same `channel_not_found` a missing id gets, never a refusal that names what
// kind of channel sits behind the id.
const resolveChannelForMemberChange = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  channelId: string,
): Promise<{ refusal: ChannelMemberChange } | { channel: MemberChangeChannel }> => {
  const channel = await loadChannelForMemberChange(prisma, actorContext, channelId)
  if (!channel || !channel.actorCanSee) return { refusal: { kind: 'channel_not_found' } }
  if (channel.systemChannelType || channel.dashboardId) return { refusal: { kind: 'system_managed' } }
  if (channel.type === 'dm') return { refusal: { kind: 'dm_members_fixed' } }
  return { channel }
}

const refuseUnlessManager = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  channelId: string,
  channel: MemberChangeChannel,
): Promise<ChannelMemberChange | null> => {
  const manage = await canModifyChannel(prisma, {
    channelId,
    isOrganizationAdmin: isAdminActor(actorContext),
    organizationId: actorContext.tenant.organizationId,
    teamId: selectedTeamIdOf(actorContext.tenant),
    userId: actorContext.actor.actorId,
  })
  if (manage) return null
  return channel.actorCanSee
    ? { kind: 'forbidden' }
    : { kind: 'channel_not_found' }
}

/**
 * Whether `target` may join `channelId` inside `teamId` (docs/standards/project-guests.md).
 *
 * A live UOA guest (`target.isGuest`) has no `GuestSetup` row before their first
 * sign-in, so relying on `channelInTeamWhere` alone would treat them as a full
 * member and let them into standalone channels or projects they were not given.
 * Requiring explicit membership in a non-root project enforces guest isolation
 * even before first sign-in; non-UOA / local DB guest setups keep the existing
 * `channelInTeamWhere` check.
 */
export const isTargetAllowedInChannel = async (
  prisma: PrismaClient,
  input: { channelId: string; teamId: string; target: LiveTeamPerson },
): Promise<boolean> => {
  if (input.target.isGuest) {
    return (await prisma.channel.count({
      where: {
        id: input.channelId,
        project: {
          is: {
            channelRoot: false,
            ...projectInTeamWhere(input.teamId, null),
            members: { some: { userId: input.target.userId } },
          },
        },
      },
    })) > 0
  }
  return (await prisma.channel.count({
    where: {
      id: input.channelId,
      AND: [channelInTeamWhere(input.teamId, input.target.userId)],
    },
  })) > 0
}

export const addMemberToChannel = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: { channelId: string; userId: string },
  deps: { readPeople?: typeof listLiveTeamPeople } = {},
): Promise<ChannelMemberChange> => {
  const resolved = await resolveChannelForMemberChange(prisma, actorContext, input.channelId)
  if ('refusal' in resolved) return resolved.refusal

  const refusal = await refuseUnlessManager(
    prisma,
    actorContext,
    input.channelId,
    resolved.channel,
  )
  if (refusal) return refusal

  const teamId = selectedTeamIdOf(actorContext.tenant)
  const people = await (deps.readPeople ?? listLiveTeamPeople)(prisma, {
    organizationId: actorContext.tenant.organizationId,
    teamId,
    uoaIdentity: actorContext.actionContext.uoaIdentity,
  }, { assuranceResolver: actorHumanAssuranceResolver(actorContext) })
  const target = people.find(person => person.userId === input.userId)
  if (!target) return { kind: 'target_not_in_organization' }
  if (!await isTargetAllowedInChannel(prisma, { channelId: input.channelId, teamId, target })) {
    return { kind: 'guest_outside_project' }
  }

  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM channels WHERE id = ${input.channelId}::uuid FOR UPDATE`
    await admitChannelMember(tx, actorContext, input.channelId, input.userId)
  })
  return { kind: 'changed' }
}

export const removeMemberFromChannel = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: { channelId: string; userId: string },
): Promise<ChannelMemberChange> => {
  const resolved = await resolveChannelForMemberChange(prisma, actorContext, input.channelId)
  if ('refusal' in resolved) return resolved.refusal

  // Leaving is not managing. A person may always take themselves out of a
  // channel they are in, which is the one membership write that needs no
  // authority over the channel.
  const isLeaving = input.userId === actorContext.actor.actorId
  if (isLeaving) {
    if (!resolved.channel.actorIsMember) return { kind: 'channel_not_found' }
  } else {
    const refusal = await refuseUnlessManager(
      prisma,
      actorContext,
      input.channelId,
      resolved.channel,
    )
    if (refusal) return refusal
  }

  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM channels WHERE id = ${input.channelId}::uuid FOR UPDATE`
    const removed = await tx.channelMember.deleteMany({ where: { channelId: input.channelId, userId: input.userId } })
    // Somebody else, or a second press, got here first: nothing changed, so
    // there is nothing to record.
    if (!removed.count) return
    // A request followed by a separate invitation cannot restore access after leaving.
    await tx.message.updateMany({ where: pendingRequestWhere(input.channelId, input.userId),
      data: { metadata: { channelAccess: 'requestClosed' } } })
    await recordAuditEventInTransaction(tx, {
      actorContext,
      action: 'channel.member_removed',
      resourceId: input.channelId,
      resourceType: 'channel',
      outcome: 'success',
      metadata: { left: isLeaving, memberUserId: input.userId },
    })
  })
  return { kind: 'changed' }
}

export const validateTenantHierarchy = async (
  prisma: PrismaClient,
  organizationId: string,
  teamId: string,
): Promise<boolean> =>
  (await loadTeamProjectScope(prisma, { organizationId, teamId })) !== null
