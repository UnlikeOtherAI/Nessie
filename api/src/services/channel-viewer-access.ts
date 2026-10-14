import type { ChannelSystemType, PrismaClient } from '@prisma/client'
import { channelInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import { getChannelIfMember as getChannelIfMemberShared } from '@nessie/team-admin'
import { canReadDashboardConversation } from '@nessie/dashboard'
import { canReadAgentMailbox, resolveCommsActivityRoomAccess } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'

/** Channel audiences shared by request subscriptions and live delivery checks. */
export const createChannelViewerAccess = (prisma: PrismaClient) => {
  // `teamId` (the selected team) is asked first: another team's channel is missing.
  const getVisibleChannel = async (
    userId: string,
    organizationId: string,
    channelId: string,
    teamId: string,
    uoaIdentity?: UoaSessionIdentity,
  ): Promise<{
    systemChannelType?: ChannelSystemType
    type: string
    visibility: string
  } | null> => {
    const channel = await prisma.channel.findUnique({
      where: { id: channelId, AND: [channelInTeamWhere(teamId)] },
      select: {
        deletedAt: true,
        dashboardId: true,
        systemChannelType: true,
        type: true,
        organizationId: true,
        visibility: true,
        members: { where: { userId }, select: { id: true }, take: 1 },
      },
    })
    // A soft-deleted channel is invisible to every reader, including the
    // realtime scope check (`filterAuthorizedScopes`) that asks this.
    if (!channel || channel.deletedAt) return null
    if (channel.organizationId !== organizationId) return null
    // Operations follow the mailbox's live agent entitlement, not stale room membership.
    if (channel.systemChannelType === 'agent_email') {
      const mailbox = await prisma.agentMailbox.findUnique({ where: { channelId }, select: { id: true } })
      if (!mailbox || !await canReadAgentMailbox(prisma, { mailboxId: mailbox.id,
        organizationId, teamId, userId, uoaIdentity })) return null
      return { type: channel.type, visibility: channel.visibility, systemChannelType: channel.systemChannelType }
    }
    if (channel.systemChannelType === 'client_channel') {
      const access = await resolveCommsActivityRoomAccess(prisma, {
        channelId, organizationId, teamId, userId, uoaIdentity, allowStoredIdentity: !uoaIdentity,
      })
      return access ? { systemChannelType: channel.systemChannelType,
        type: channel.type, visibility: channel.visibility } : null
    }
    if (channel.dashboardId && !(await canReadDashboardConversation(prisma, {
      dashboardId: channel.dashboardId, userId, organizationId, teamId, uoaIdentity,
    }))) return null
    if (channel.dashboardId) return { type: channel.type, visibility: channel.visibility }
    // DMs and other system rooms are participant-only, regardless of their stored
    // visibility. Keep this aligned with buildAccessibleChannelWhere/search.
    if (channel.type === 'standard' && channel.systemChannelType === null && channel.visibility === 'public') {
      return {
        systemChannelType: channel.systemChannelType ?? undefined,
        type: channel.type,
        visibility: channel.visibility,
      }
    }
    // Protected and private channels require membership
    if (channel.members.length > 0) {
      return {
        systemChannelType: channel.systemChannelType ?? undefined,
        type: channel.type,
        visibility: channel.visibility,
      }
    }
    return null
  }

  const isChannelMember = async (userId: string, channelId: string): Promise<boolean> =>
    (await prisma.channelMember.count({ where: { userId, channelId } })) > 0

  const getChannelIfMember = (userId: string, organizationId: string, channelId: string, teamId: string) =>
    getChannelIfMemberShared(prisma, userId, organizationId, channelId, teamId)

  // A connection carries its session's team, so a public channel's event on the
  // organisation scope reaches only that channel's own team.
  const canAccessChannelRealtimeEvent = async (input: {
    uoaIdentity?: UoaSessionIdentity
    channelId: string
    organizationId: string
    teamId?: string
    userId: string
  }): Promise<boolean> =>
    (await getVisibleChannel(input.userId, input.organizationId, input.channelId,
      selectedTeamIdOf(input), input.uoaIdentity)) !== null

  // Dashboard scopes are subscription-authorized and rechecked at delivery;
  // an opaque id is never an entitlement and a revoked grant stops the stream.
  const canAccessDashboardRealtimeEvent = async (input: {
    uoaIdentity?: UoaSessionIdentity
    dashboardId: string
    organizationId: string
    teamId?: string
    userId: string
  }): Promise<boolean> => canReadDashboardConversation(prisma, { ...input, teamId: selectedTeamIdOf(input) })

  return { getVisibleChannel, isChannelMember, getChannelIfMember,
    canAccessChannelRealtimeEvent, canAccessDashboardRealtimeEvent }
}
