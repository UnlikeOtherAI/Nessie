import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FastifyReply } from 'fastify'
import { sendApiError } from './api.js'

/** Platform authority is the current human flag, never an organisation role. */
export const requireSuperAdmin = async (
  prisma: Pick<PrismaClient, 'user'>,
  actorContext: AuthorizedActionContext,
  reply: FastifyReply,
): Promise<boolean> => {
  if (actorContext.actor.actorType !== 'user') {
    sendApiError(reply, 403, 'FORBIDDEN', 'Super-admin access required')
    return false
  }
  const user = await prisma.user.findUnique({
    where: { id: actorContext.actor.actorId }, select: { superAdmin: true },
  })
  if (user?.superAdmin) return true
  sendApiError(reply, 403, 'FORBIDDEN', 'Super-admin access required')
  return false
}
