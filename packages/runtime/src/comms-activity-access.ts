import type { Prisma, PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { commsEndpointAudienceWhere, isLiveCommsTeamMember } from './comms-team-membership.js'
import { resolveLiveEntitlements } from './uoa-live-entitlements.js'

type ActivityViewer = {
  organizationId: string
  teamId: string
  userId: string
  uoaIdentity?: UoaSessionIdentity
  uoaTeamRoles?: Record<string, string>
  /** Delivery rechecks have no request identity and explicitly opt in. */
  allowStoredIdentity?: boolean
}

/** A Clients room belongs to one endpoint in the selected team, never a directory. */
export const commsActivityChannelWhere = (
  input: Pick<ActivityViewer, 'organizationId' | 'teamId' | 'userId'>,
): Prisma.ChannelWhereInput => ({
  organizationId: input.organizationId,
  ...channelInTeamWhere(input.teamId, input.userId),
  deletedAt: null,
  type: 'standard',
  systemChannelType: 'client_channel',
  commsEndpointRoom: { is: { organizationId: input.organizationId, teamId: input.teamId } },
})

/**
 * Activity inherits the endpoint's live team audience, not ChannelMember rows.
 * Only an endpoint responder or manager may steer its agent through chat.
 */
export const resolveCommsActivityRoomAccess = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: ActivityViewer & { channelId: string },
  resolveEntitlements: typeof resolveLiveEntitlements = resolveLiveEntitlements,
): Promise<{ canPost: boolean } | null> => {
  const endpoint = await prisma.commsEndpoint.findFirst({
    where: {
      roomChannelId: input.channelId,
      organizationId: input.organizationId,
      teamId: input.teamId,
      roomChannel: { is: commsActivityChannelWhere(input) },
      ...commsEndpointAudienceWhere(input.userId),
    },
    select: { status: true, grants: { where: { userId: input.userId }, select: { role: true } } },
  })
  if (!endpoint) return null
  if (input.uoaTeamRoles !== undefined) {
    if (!await isLiveCommsTeamMember(prisma, input)) return null
    const role = endpoint.grants[0]?.role
    return { canPost: endpoint.status !== 'disconnected' && (role === 'responder' || role === 'manager') }
  }
  const entitlements = await resolveEntitlements(prisma, input)
  if (entitlements.kind === 'denied') return null
  const isMember = entitlements.kind === 'uoa'
    ? entitlements.teamIds.includes(input.teamId)
    : await isLiveCommsTeamMember(prisma, input)
  if (!isMember) return null
  const role = endpoint.grants[0]?.role
  return { canPost: endpoint.status !== 'disconnected' && (role === 'responder' || role === 'manager') }
}
