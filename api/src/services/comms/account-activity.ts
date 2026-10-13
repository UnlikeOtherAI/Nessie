import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { mapChannelRecord } from '@nessie/team-admin'
import { visibleCommsTeamIds } from './access.js'

/** Clients owns its internal work feed; channel membership never grants this read. */
export const loadCommsAccountActivity = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  endpointId: string,
  threadId?: string,
) => {
  const teamIds = await visibleCommsTeamIds(prisma, actor)
  const endpoint = await prisma.commsEndpoint.findFirst({
    where: { id: endpointId, organizationId: actor.tenant.organizationId, teamId: { in: teamIds } },
    select: { id: true, teamId: true, label: true, roomChannel: true },
  })
  const room = endpoint?.roomChannel
  if (!room || room.organizationId !== actor.tenant.organizationId || room.teamId !== endpoint.teamId
    || room.deletedAt || room.systemChannelType !== 'client_channel' || room.projectId !== null) return null
  const thread = await prisma.thread.findFirst({
    where: { channelId: room.id, ...(threadId ? { id: threadId } : {}) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, agentId: true },
  })
  if (!thread) return null
  const channel = await mapChannelRecord(prisma, room, actor.actor.actorId, { actorContext: actor })
  return {
    label: endpoint.label,
    channel: { ...channel, clientsEndpointId: endpoint.id, viewerCanPost: false, viewerCanManage: false,
      viewerCanManageAgents: false,
      viewerCanConfigureAnnouncements: false, viewerIsMember: true },
    threadId: thread.id,
    agentId: thread.agentId,
  }
}
