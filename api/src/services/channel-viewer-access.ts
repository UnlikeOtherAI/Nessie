import { resolveOriginalReaderEntitlements } from './original-reader-authority.js'
import { AuthorizedActionContextSchema, type AuthorizedActionContext, type UoaSessionIdentity } from '@nessie/schemas'
import type { ChannelSystemType, PrismaClient } from '@prisma/client'
import { channelInTeamWhere, selectedTeamIdOf, splitTeamScope, type TeamScope } from '@nessie/db'
import { getChannelIfMember as getChannelIfMemberShared } from '@nessie/team-admin'
import { canReadDashboardConversation } from '@nessie/dashboard'
import { canReadAgentMailbox, resolveCommsActivityRoomAccess, prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'

/** Channel audiences shared by request subscriptions and live delivery checks. */
export const createChannelViewerAccess = (prisma: PrismaClient, humanAuthority?: HumanAuthorityAdmission) => {
  // `scope` (the selected team, or a guest's reach) is asked first: another
  // team's channel, or for a guest one outside their projects, is missing.
  const getVisibleChannel = async (
    userId: string,
    organizationId: string,
    channelId: string,
    scope: TeamScope,
    sourceActor?: AuthorizedActionContext,
  ): Promise<{
    systemChannelType?: ChannelSystemType
    type: string
    visibility: string
  } | null> => {
    const { teamId, reach } = splitTeamScope(scope)
    const channel = await prisma.channel.findUnique({
      where: { id: channelId, AND: [channelInTeamWhere(scope)] },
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
    // A guest reads ordinary rooms of their projects only (docs/plans/2026-12-17-project-guests).
    if (reach && (channel.type !== 'standard' || channel.systemChannelType !== null || channel.dashboardId)) return null
    // Operations follow the mailbox's live agent entitlement, not stale room membership.
    if (channel.systemChannelType === 'agent_email') {
      const mailbox = await prisma.agentMailbox.findUnique({ where: { channelId }, select: { id: true } })
      if (!mailbox || !await canReadAgentMailbox(prisma, { mailboxId: mailbox.id,
        organizationId, teamId, userId, uoaIdentity: sourceActor?.actionContext.uoaIdentity },
        { actorContext: sourceActor })) return null
      return { type: channel.type, visibility: channel.visibility, systemChannelType: channel.systemChannelType }
    }
    if (channel.systemChannelType === 'client_channel') {
      const access = await resolveCommsActivityRoomAccess(prisma, {
        channelId, organizationId, teamId, userId, uoaIdentity: sourceActor?.actionContext.uoaIdentity,
      }, (_db, scope) => resolveOriginalReaderEntitlements(prisma, { ...scope, teamId }, sourceActor))
      return access ? { systemChannelType: channel.systemChannelType,
        type: channel.type, visibility: channel.visibility } : null
    }
    if (channel.dashboardId && !(await canReadDashboardConversation(prisma, {
      dashboardId: channel.dashboardId, userId, organizationId, teamId, sourceActor,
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
    channelId: string
    uoaIdentity?: UoaSessionIdentity
    organizationId: string
    teamId?: string
    userId: string
  }): Promise<boolean> => {
    let actor: AuthorizedActionContext | undefined
    if (input.uoaIdentity) {
      if (!humanAuthority) return false
      const source = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: input.userId },
        tenant: { organizationId: input.organizationId, teamId: selectedTeamIdOf(input) },
        actionContext: { requestId: 'channel-delivery', uoaIdentity: input.uoaIdentity } })
      actor = (await prepareActorHumanAuthority(humanAuthority, source)).actorContext
      if (!actor) return false
    }
    return (await getVisibleChannel(input.userId, input.organizationId, input.channelId,
      selectedTeamIdOf(input), actor)) !== null
  }

  // Dashboard scopes are subscription-authorized and rechecked at delivery;
  // an opaque id is never an entitlement and a revoked grant stops the stream.
  const canAccessDashboardRealtimeEvent = async (input: {
    dashboardId: string
    uoaIdentity?: UoaSessionIdentity
    sourceActor?: AuthorizedActionContext
    organizationId: string
    teamId?: string
    userId: string
  }): Promise<boolean> => {
    let sourceActor = input.sourceActor
    if (!sourceActor && input.uoaIdentity) {
      if (!humanAuthority) return false
      const original = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: input.userId },
        tenant: { organizationId: input.organizationId, teamId: selectedTeamIdOf(input) },
        actionContext: { requestId: 'dashboard-delivery', uoaIdentity: input.uoaIdentity } })
      sourceActor = (await prepareActorHumanAuthority(humanAuthority, original)).actorContext
      if (!sourceActor) return false
    }
    return canReadDashboardConversation(prisma, { ...input, sourceActor, teamId: selectedTeamIdOf(input) })
  }

  return { getVisibleChannel, isChannelMember, getChannelIfMember,
    canAccessChannelRealtimeEvent, canAccessDashboardRealtimeEvent }
}
