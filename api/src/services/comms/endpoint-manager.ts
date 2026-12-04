import type { PrismaClient } from '@prisma/client'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'

import { PRIVATE_OUTBOX_PREFIX, sharedClientsEndpointWhere } from '@nessie/team-admin'
import { visibleCommsEndpointWhere } from './access.js'

/**
 * Active team members may manage a website chat or restricted email channel when granted management.
 */
export const findManagedCommsEndpoint = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  id: string,
) => {
  const visible = await visibleCommsEndpointWhere(prisma, actor)
  return prisma.commsEndpoint.findFirst({
    where: {
      ...sharedClientsEndpointWhere,
      externalAccountId: { not: { startsWith: PRIVATE_OUTBOX_PREFIX } },
      id,
      AND: [visible],
      OR: [
        ...(isAdminActor(actor) ? [{ audience: 'team' as const }] : []),
        {
          grants: { some: { userId: actor.actor.actorId, role: 'manager' } },
          ...(isAdminActor(actor) ? {} : { OR: [{ audience: { in: ['team', 'personal'] } },
            { provider: 'web' }, { provider: 'email', grantRequired: true }] }),
        },
      ],
    },
    include: { mailboxConnection: true, metaPageConnection: true },
  })
}
