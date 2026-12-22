import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FastifyReply } from 'fastify'
import { sendApiError } from './api.js'

/** Platform authority is the current human flag, never an organisation role. */
export const isPlatformSuperAdmin = async (
  prisma: Pick<PrismaClient, 'user'>,
  actorContext: AuthorizedActionContext,
): Promise<boolean> => {
  if (actorContext.actor.actorType !== 'user') return false
  const user = await prisma.user.findUnique({
    where: { id: actorContext.actor.actorId }, select: { superAdmin: true },
  })
  return user?.superAdmin === true
}

export const requireSuperAdmin = async (
  prisma: Pick<PrismaClient, 'user'>,
  actorContext: AuthorizedActionContext,
  reply: FastifyReply,
): Promise<boolean> => {
  if (await isPlatformSuperAdmin(prisma, actorContext)) return true
  sendApiError(reply, 403, 'FORBIDDEN', 'Super-admin access required')
  return false
}
