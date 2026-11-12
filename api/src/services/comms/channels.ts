import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { commsEndpointsVisibleToActor, visibleCommsTeamIds } from './access.js'

/** Shared channel discovery for a person's live selected-team Clients scope. */
export const listClientsChannels = async (prisma: PrismaClient, actor: AuthorizedActionContext) => {
  const teamIds = await visibleCommsTeamIds(prisma, actor)
  const endpoints = await prisma.commsEndpoint.findMany({
    orderBy: { label: 'asc' },
    select: { address: true, grants: { select: { role: true }, where: { userId: actor.actor.actorId } },
      id: true, label: true, provider: true, status: true },
    where: { organizationId: actor.tenant.organizationId, teamId: { in: teamIds },
      AND: [commsEndpointsVisibleToActor(actor)] },
  })
  return { channels: endpoints.map(({ grants, ...endpoint }) => ({ ...endpoint, role: grants[0]?.role ?? null })) }
}
