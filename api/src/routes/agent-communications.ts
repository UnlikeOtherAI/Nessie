import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  AgentCommunicationDetailSchema, AgentCommunicationPageSchema, AgentIdSchema,
} from '@nessie/schemas'
import {
  AgentCommunicationCursorError, getAgentCommunication, listAgentCommunications,
} from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

const querySchema = z.object({
  cursor: z.string().min(1).optional(), limit: z.coerce.number().int().min(1).max(50).optional(),
  q: z.string().max(200).optional(),
})

export const registerAgentCommunicationRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/agents/:agentId/communications', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const { agentId } = request.params as { agentId: string }
    if (!AgentIdSchema.safeParse(agentId).success) {
      return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    }
    const query = parseInput(querySchema, request.query ?? {}, reply)
    if (!query) return reply
    try {
      const page = await listAgentCommunications(deps.prisma, actor, agentId, {
        ...query, cursorSecret: deps.authSecret,
      })
      if (!page) return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return createApiResponse(AgentCommunicationPageSchema.parse(page.data), page.meta)
    } catch (error) {
      if (error instanceof AgentCommunicationCursorError) {
        return sendApiError(reply, 400, 'COMMUNICATION_CURSOR_INVALID', 'Invalid communication cursor', 'query')
      }
      throw error
    }
  })
  app.get('/api/agents/:agentId/communications/:communicationId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const { agentId, communicationId } = request.params as { agentId: string; communicationId: string }
    if (!AgentIdSchema.safeParse(agentId).success) {
      return sendApiError(reply, 404, 'COMMUNICATION_NOT_FOUND', 'Communication not found')
    }
    const detail = await getAgentCommunication(deps.prisma, actor, agentId, communicationId)
    if (!detail) return sendApiError(reply, 404, 'COMMUNICATION_NOT_FOUND', 'Communication not found')
    return createApiResponse(AgentCommunicationDetailSchema.parse(detail))
  })
}
