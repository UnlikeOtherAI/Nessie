import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { canModifyChannel, isGroupDm, loadTeamProjectScope } from '@nessie/team-admin'
import { UoaRosterIdentityError } from '@nessie/team-admin'
import type { UoaIdentityDirectory } from './uoa-identity-directory.js'
import { listSelectedTeamPeople } from './selected-team-people.js'

import { emitAuditEvent } from './audit.js'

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
      AND: [channelInTeamWhere(selectedTeamIdOf(actorContext.tenant)), {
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

export const addMemberToChannel = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: { channelId: string; userId: string },
  identityDirectory?: UoaIdentityDirectory,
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

  const organizationId = actorContext.tenant.organizationId
  const teamId = selectedTeamIdOf(actorContext.tenant)
  const organization = await prisma.organization.findUnique({ where: { id: organizationId },
    select: { externalOrgId: true } })
  if (!organization) return { kind: 'target_not_in_organization' }
  if (organization.externalOrgId) {
    if (!identityDirectory) throw new UoaRosterIdentityError('The selected team directory is unavailable.')
    const people = await listSelectedTeamPeople(prisma, {
      organizationId, teamId, identity: actorContext.actionContext.uoaIdentity,
    }, identityDirectory)
    if (!people.some(person => person.id === input.userId)) return { kind: 'target_not_in_organization' }
  } else {
    const member = await prisma.organizationMember.count({ where: {
      organizationId, userId: input.userId, deactivatedAt: null,
      user: { uoaSub: null, teamMembers: { some: { teamId } } },
    } })
    if (!member) return { kind: 'target_not_in_organization' }
  }

  await prisma.channelMember.upsert({
    where: { channelId_userId: { channelId: input.channelId, userId: input.userId } },
    create: { channelId: input.channelId, userId: input.userId },
    update: {},
  })
  await emitAuditEvent(prisma, {
    actorContext,
    action: 'channel.member_added',
    resourceId: input.channelId,
    resourceType: 'channel',
    outcome: 'success',
    metadata: { memberUserId: input.userId },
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

  await prisma.channelMember.deleteMany({
    where: { channelId: input.channelId, userId: input.userId },
  })
  await emitAuditEvent(prisma, {
    actorContext,
    action: 'channel.member_removed',
    resourceId: input.channelId,
    resourceType: 'channel',
    outcome: 'success',
    metadata: { left: isLeaving, memberUserId: input.userId },
  })
  return { kind: 'changed' }
}

export const validateTenantHierarchy = async (
  prisma: PrismaClient,
  organizationId: string,
  teamId: string,
): Promise<boolean> =>
  (await loadTeamProjectScope(prisma, { organizationId, teamId })) !== null
