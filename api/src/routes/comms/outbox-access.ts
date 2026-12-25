import type { AuthorizedActionContext } from '@nessie/schemas'
import { OutboxError, SelectedTeamManagementError } from '@nessie/team-admin'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { sendApiError } from '../../lib/api.js'
import { requireMailMutationRequest } from '../connected-mail-route-context.js'
import type { RouteDeps } from '../types.js'

export const outboxRouteAccess = (deps: RouteDeps) => {
  const actorFor = (request: FastifyRequest, reply: FastifyReply): AuthorizedActionContext | null => {
    const actor = deps.requireActorContext(request, reply)
    return actor && deps.requireUserActor(actor, reply) ? actor : null
  }
  const mutatorFor = (request: FastifyRequest, reply: FastifyReply, options: { emptyBody?: boolean } = {}) => {
    const actor = actorFor(request, reply)
    return actor && requireMailMutationRequest(request, reply, deps, options) ? actor : null
  }
  const fail = (reply: FastifyReply, error: unknown): FastifyReply => {
    if (error instanceof SelectedTeamManagementError) {
      return sendApiError(reply, error.status, error.code, 'Team access unavailable')
    }
    if (error instanceof OutboxError) {
      return sendApiError(reply, error.status, error.code, error.message, undefined, error.details)
    }
    throw error
  }

  return { actorFor, mutatorFor, fail }
}
