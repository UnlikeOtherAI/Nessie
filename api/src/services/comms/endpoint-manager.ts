import type { PrismaClient } from '@prisma/client'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'

import { visibleCommsTeamIds } from './access.js'
import { commsEndpointVisibleTo } from '@nessie/team-admin'

/**
 * The endpoint when this request's person manages it: an organisation
 * administrator on one of their visible teams who holds the endpoint's
 * `manager` grant. Null otherwise, which every route answers as not found.
 */
export const findManagedCommsEndpoint = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  id: string,
) => {
  if (!isAdminActor(actor)) return null
  const teamIds = await visibleCommsTeamIds(prisma, actor)
  return prisma.commsEndpoint.findFirst({
    where: {
      id,
      organizationId: actor.tenant.organizationId,
      teamId: { in: teamIds },
      AND: [commsEndpointVisibleTo(actor.actor.actorId)],
      grants: { some: { userId: actor.actor.actorId, role: 'manager' } },
    },
    include: { mailboxConnection: true, metaPageConnection: true },
  })
}
