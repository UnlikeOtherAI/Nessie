import type { PrismaClient } from '@prisma/client'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'

import { visibleCommsTeamIds } from './access.js'

/**
 * A live member manages a restricted email channel when it grants them
 * manager access. Team-visible channels retain the administrator requirement.
 */
export const findManagedCommsEndpoint = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  id: string,
) => {
  const teamIds = await visibleCommsTeamIds(prisma, actor)
  return prisma.commsEndpoint.findFirst({
    where: {
      id,
      organizationId: actor.tenant.organizationId,
      teamId: { in: teamIds },
      grants: { some: { userId: actor.actor.actorId, role: 'manager' } },
      ...(isAdminActor(actor) ? {} : { provider: 'email', grantRequired: true }),
    },
    include: { mailboxConnection: true, metaPageConnection: true },
  })
}
