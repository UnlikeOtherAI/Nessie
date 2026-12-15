import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { UoaIdentityDirectory } from '../uoa-identity-directory.js'
import { eligibleCommsAssignees } from './access.js'

/** Fresh selected-team membership and an explicit channel sending grant, for any first human message. */
export const maySendFromCommsEndpoint = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  endpoint: { id: string; teamId: string }, directory?: UoaIdentityDirectory) => {
  if (actor.tenant.teamId !== endpoint.teamId) return false
  const grant = await prisma.commsEndpointGrant.findUnique({ where: {
    endpointId_userId: { endpointId: endpoint.id, userId: actor.actor.actorId },
  }, select: { role: true } })
  if (grant?.role !== 'responder' && grant?.role !== 'manager') return false
  return (await eligibleCommsAssignees(prisma, actor, [endpoint.teamId], directory))
    .some((user) => user.id === actor.actor.actorId)
}
