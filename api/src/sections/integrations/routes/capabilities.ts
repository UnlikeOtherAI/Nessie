import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { CreateTemporaryContextSessionBodySchema, TemporaryContextSessionSchema } from '../contracts/tools.js'
import { createApiResponse, parseInput, sendApiError } from '../../../platform/http.js'
import {
  CAPABILITY_ERROR_CODES,
  CapabilityError,
  createTemporaryContextSession,
  dropTemporaryContextSession,
  listTemporaryContextSessions,
} from '../services/capabilities.js'
import type { IntegrationsSectionDeps } from '../deps.js'

const CapabilitySessionsQuerySchema = z.object({
  agentId: z.string().min(1).optional(),
  includeDropped: z.string().optional(),
  runId: z.string().min(1).optional(),
  threadId: z.string().min(1).optional(),
})

const SessionParamsSchema = z.object({
  sessionId: z.string().min(1),
})

export const registerCapabilityRoutes = (
  app: FastifyInstance,
  deps: Pick<IntegrationsSectionDeps, 'prisma' | 'requireActorContext' | 'requireOwner'>,
): void => {
  const { prisma, requireActorContext, requireOwner } = deps

  app.get('/capabilities/sessions', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const query = parseInput(CapabilitySessionsQuerySchema, request.query ?? {}, reply, 'query')
    if (!query) {
      return reply
    }
    const sessions = await listTemporaryContextSessions(prisma, actorContext, {
      agentId: query.agentId,
      includeDropped: query.includeDropped === 'true',
      runId: query.runId,
      threadId: query.threadId,
    })
    return createApiResponse(TemporaryContextSessionSchema.array().parse(sessions))
  })

  app.post('/capabilities/sessions', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const body = parseInput(CreateTemporaryContextSessionBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    let session
    try {
      session = await createTemporaryContextSession(prisma, actorContext, body)
    }
    catch (error) {
      if (error instanceof CapabilityError) {
        const status =
          error.code === CAPABILITY_ERROR_CODES.SCOPE_REQUIRED
          || error.code === CAPABILITY_ERROR_CODES.SCOPE_AMBIGUOUS
            ? 400
            : 404
        sendApiError(reply, status, error.code, error.message)
        return reply
      }
      throw error
    }
    return reply.code(201).send(createApiResponse(TemporaryContextSessionSchema.parse(session)))
  })

  app.delete('/capabilities/sessions/:sessionId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const params = parseInput(SessionParamsSchema, request.params, reply, 'params')
    if (!params) {
      return reply
    }
    const session = await dropTemporaryContextSession(
      prisma,
      actorContext,
      params.sessionId,
    )
    if (!session) {
      sendApiError(reply, 404, 'TEMP_CONTEXT_NOT_FOUND', 'Temporary context session not found')
      return reply
    }

    return createApiResponse(TemporaryContextSessionSchema.parse(session))
  })
}
