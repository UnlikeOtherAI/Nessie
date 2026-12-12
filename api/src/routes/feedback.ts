import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import { CreateFeedbackRequestSchema, FeedbackRecordSchema, PaginationParamsSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  createFeedback,
  FeedbackServiceError,
  listFeedback,
  type FeedbackOwner,
} from '../services/feedback.js'
import type { RouteDeps } from './types.js'

export const registerFeedbackRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { config, prisma, requireActorContext, requireUserActor } = deps

  const ownerFromRequest = (request: FastifyRequest, reply: FastifyReply): FeedbackOwner | null => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return null
    if (!requireUserActor(actorContext, reply)) return null
    return {
      sourceActor: actorContext,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    }
  }

  app.get('/api/v1/billing-platform/feedback', async (request, reply) => {
    const owner = ownerFromRequest(request, reply)
    if (!owner) return reply

    const query = parseInput(PaginationParamsSchema, request.query, reply)
    if (!query) return reply
    const page = await listFeedback(prisma, owner, query)
    return createApiResponse(FeedbackRecordSchema.array().parse(page.data), page.meta)
  })

  app.post('/api/v1/billing-platform/feedback', async (request, reply) => {
    const owner = ownerFromRequest(request, reply)
    if (!owner) return reply

    const body = parseInput(CreateFeedbackRequestSchema, request.body, reply)
    if (!body) return reply

    try {
      const feedback = await createFeedback(prisma, config, owner, body)
      return reply.code(201).send(createApiResponse(FeedbackRecordSchema.parse(feedback)))
    } catch (error) {
      if (error instanceof FeedbackServiceError) {
        sendApiError(reply, error.httpStatus, error.code, error.message)
        return reply
      }
      throw error
    }
  })
}
