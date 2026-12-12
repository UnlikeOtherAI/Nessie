import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import { isAdminActor, UserRecordSchema } from '@nessie/schemas'
import { readUoaDirectoryPerson } from '../services/uoa-directory-person.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { sendMemberManagementError } from './member-management-errors.js'
import type { RouteDeps } from './types.js'

const SubjectParamsSchema = z.object({ subject: z.string().min(1).max(200) }).strict()

/** A single changed person, resolved with the current reader's exact selected-team authority. */
export const registerUserBySubjectRoute = (
  app: FastifyInstance,
  deps: Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'uoaAssuranceResolver'>,
): void => {
  app.get('/api/v1/identity/users/by-subject/:subject', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(SubjectParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const identity = actor.actionContext.uoaIdentity
    const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
    if (!identity || !teamId) return sendApiError(reply, 404, 'NOT_FOUND', 'Person not found')
    try {
      const person = await readUoaDirectoryPerson(deps.prisma, { organizationId: actor.tenant.organizationId,
        teamId, viewerUserId: actor.actor.actorId, isAdmin: isAdminActor(actor), identity, subject: params.subject },
      { assuranceResolver: deps.uoaAssuranceResolver })
      if (!person) return sendApiError(reply, 404, 'NOT_FOUND', 'Person not found')
      return createApiResponse(UserRecordSchema.parse(person))
    } catch (error) {
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
  })
}
