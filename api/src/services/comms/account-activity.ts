import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { mapChannelRecord } from '@nessie/team-admin'
import { visibleCommsTeamIds } from './access.js'
import { commsEndpointVisibleTo } from '@nessie/team-admin'

/** Internal kickoff prompts and removed replies are not reviewable agent updates. */
export const commsActivityUpdateWhere: Prisma.MessageWhereInput = {
  role: { not: 'system' }, deletedAt: null, rootMessageId: null,
}

/** The same selected-team admission owns history and every exact thread read. */
export const findCommsActivityRoom = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, endpointId: string,
) => {
  const teamIds = await visibleCommsTeamIds(prisma, actor)
  const endpoint = await prisma.commsEndpoint.findFirst({
    where: { id: endpointId, organizationId: actor.tenant.organizationId, teamId: { in: teamIds },
      AND: [commsEndpointVisibleTo(actor.actor.actorId)] },
    select: { id: true, teamId: true, label: true, roomChannel: true },
  })
  const room = endpoint?.roomChannel
  if (!room || room.organizationId !== actor.tenant.organizationId || room.teamId !== endpoint.teamId
    || room.deletedAt || room.systemChannelType !== 'client_channel' || room.projectId !== null) return null
  return { endpoint, room }
}

/** Clients owns its internal work feed; channel membership never grants this read. */
export const loadCommsAccountActivity = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, endpointId: string, threadId?: string,
) => {
  const admitted = await findCommsActivityRoom(prisma, actor, endpointId)
  if (!admitted) return null
  const { endpoint, room } = admitted
  const findThread = (withUpdates: boolean) => prisma.thread.findFirst({
    where: { channelId: room.id, ...(threadId ? { id: threadId } : {}),
      ...(withUpdates ? { messages: { some: commsActivityUpdateWhere } } : {}) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, agentId: true },
  })
  // An explicit link never changes threads. A bare doorway prefers reviewable
  // work; a newly created kickoff must not mask the older retained notice.
  const thread = threadId ? await findThread(false) : await findThread(true) ?? await findThread(false)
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
