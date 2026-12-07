import type { Prisma, PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { CommsConnectionListResponseSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { listOwnedCommsConnections } from '@nessie/team-admin'
import { serializeConnectionSummary } from '../../routes/comms/serialize.js'

export const listCommsConnectionsForActor = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  selection?: Prisma.CommsConnectionWhereInput) => {
  const rows = await listOwnedCommsConnections(prisma, {
    organizationId: actor.tenant.organizationId,
    teamId: selectedTeamIdOf(actor.tenant),
    userId: actor.actor.actorId,
    ...(selection ? { selection } : {}),
  })
  return CommsConnectionListResponseSchema.parse({
    connections: rows.map(({ connection, resourceCount, syncedResourceCount }) =>
      serializeConnectionSummary(connection, { total: resourceCount, synced: syncedResourceCount })),
  })
}
