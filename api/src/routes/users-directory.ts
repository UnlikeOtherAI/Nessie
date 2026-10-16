import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, type UoaSessionIdentity } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'

import { UserRecordSchema, type UserRecord } from '../contracts/users-presence.js'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { sendMemberManagementError } from './member-management-errors.js'
import type { RouteDeps } from './types.js'
import { toMemberDirectoryView } from '../services/users.js'

export type UserDirectoryRouteDeps = Pick<RouteDeps, 'requireActorContext'> & {
  isUoaBound: (organizationId: string) => Promise<boolean>
  readBoundUsers: (input: {
    organizationId: string
    teamId: string
    userId: string
    uoaIdentity: UoaSessionIdentity
  }) => Promise<UserRecord[]>
  readLocalUsers: (organizationId: string) => Promise<UserRecord[]>
}

/** Register the person directory against explicit read capabilities. */
export const registerUserDirectoryRoute = (
  app: FastifyInstance,
  deps: UserDirectoryRouteDeps,
): void => {
  app.get('/api/users', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply

    const shapeForActor = (users: UserRecord[]): UserRecord[] =>
      isAdminActor(actorContext) ? users : toMemberDirectoryView(users, actorContext.actor.actorId)
    const organizationId = actorContext.tenant.organizationId
    if (await deps.isUoaBound(organizationId)) {
      if (!actorContext.actionContext.uoaIdentity) {
        sendApiError(
          reply,
          403,
          'UOA_SESSION_REQUIRED',
          'UnlikeOtherAI could not verify your session. Sign in again and select this team.',
        )
        return reply
      }
      try {
        const users = await deps.readBoundUsers({
          organizationId,
          teamId: selectedTeamIdOf(actorContext.tenant),
          userId: actorContext.actor.actorId,
          uoaIdentity: actorContext.actionContext.uoaIdentity,
        })
        return createApiResponse(UserRecordSchema.array().parse(shapeForActor(users)))
      } catch (error) {
        if (sendMemberManagementError(request, reply, error, 'team')) return reply
        throw error
      }
    }
    try {
      const users = await deps.readLocalUsers(organizationId)
      return createApiResponse(UserRecordSchema.array().parse(shapeForActor(users)))
    } catch (error) {
      if (sendMemberManagementError(request, reply, error, 'organization')) return reply
      throw error
    }
  })
}
