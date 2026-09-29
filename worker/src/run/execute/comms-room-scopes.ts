import type { PrismaClient } from '@prisma/client'

import type { BasisScope } from './disclosure-basis.js'

/**
 * What a Clients channel's agent activity room already implies about who may
 * read an answer written there: the channel's organisation and team, and the
 * room's project, team, channel and agents. A reply built from nothing beyond
 * these reveals nothing its audience could not already reach; anything else a
 * run consumed is an external source the approver is shown.
 */
export const commsRoomImpliedScopes = async (
  prisma: PrismaClient,
  endpoint: { organizationId: string; teamId: string; roomChannelId: string | null },
): Promise<BasisScope[]> => {
  const room = endpoint.roomChannelId
    ? await prisma.channel.findUnique({
      where: { id: endpoint.roomChannelId },
      select: { id: true, projectId: true, teamId: true, agentBindings: { select: { agentId: true } } },
    })
    : null
  return [
    { scopeId: endpoint.organizationId, scopeType: 'organization' },
    { scopeId: endpoint.teamId, scopeType: 'team' },
    ...(room ? [
      ...(room.projectId ? [{ scopeId: room.projectId, scopeType: 'project' }] : []),
      ...(room.teamId ? [{ scopeId: room.teamId, scopeType: 'team' }] : []),
      { scopeId: room.id, scopeType: 'channel' },
      ...room.agentBindings.map((binding) => ({ scopeId: binding.agentId, scopeType: 'agent' })),
    ] : []),
  ]
}
