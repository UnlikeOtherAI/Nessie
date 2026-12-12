import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import {
  AgentSpecialistCandidatesSchema, AgentSpecialistGraphSchema, UpsertAgentSpecialistBodySchema,
} from '@nessie/schemas'
import {
  AgentSpecialistError, listAgentSpecialistCandidates, loadAgentSpecialistGraph,
  removeAgentSpecialist, upsertAgentSpecialist,
} from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../../../platform/http.js'
import type { AgentsSectionDeps } from '../deps.js'

const RootParams = z.object({ agentId: z.string().uuid() }).strict()
const EdgeParams = RootParams.extend({ specialistId: z.string().uuid() })
const GraphQuery = z.object({
  revision: z.string().uuid().optional(), rootRunId: z.string().uuid().optional(),
}).strict()
const sendSpecialistError = (reply: FastifyReply, error: unknown) => {
  if (!(error instanceof AgentSpecialistError)) throw error
  return sendApiError(reply, error.statusCode, error.code, error.message)
}

export const registerAgentSpecialistRoutes = (
  app: FastifyInstance,
  deps: Pick<AgentsSectionDeps, 'prisma' | 'requireActorContext' | 'requireUserActor'>,
): void => {
  const actor = (
    request: Parameters<AgentsSectionDeps['requireActorContext']>[0],
    reply: FastifyReply,
  ) => {
    const context = deps.requireActorContext(request, reply)
    return context && deps.requireUserActor(context, reply) ? context : null
  }
  app.get('/:agentId/specialists', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(RootParams, request.params, reply, 'params')
    const query = parseInput(GraphQuery, request.query, reply, 'query')
    if (!params || !query) return reply
    try {
      const graph = await loadAgentSpecialistGraph(deps.prisma, context, params.agentId, query)
      return createApiResponse(AgentSpecialistGraphSchema.parse(graph))
    } catch (error) { return sendSpecialistError(reply, error) }
  })
  app.get('/:agentId/specialists/candidates', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(RootParams, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(AgentSpecialistCandidatesSchema.parse(
        await listAgentSpecialistCandidates(deps.prisma, context, params.agentId),
      ))
    } catch (error) { return sendSpecialistError(reply, error) }
  })
  app.put(
    '/:agentId/specialists/:specialistId',
    { config: { rateLimitBucket: 'agentWriteIp' } },
    async (request, reply) => {
      const context = actor(request, reply)
      if (!context) return reply
      const params = parseInput(EdgeParams, request.params, reply, 'params')
      const body = parseInput(UpsertAgentSpecialistBodySchema, request.body, reply)
      if (!params || !body) return reply
      try {
        return createApiResponse(AgentSpecialistGraphSchema.parse(
          await upsertAgentSpecialist(deps.prisma, context, params.agentId, params.specialistId, body),
        ))
      } catch (error) { return sendSpecialistError(reply, error) }
    },
  )
  app.delete(
    '/:agentId/specialists/:specialistId',
    { config: { rateLimitBucket: 'agentWriteIp' } },
    async (request, reply) => {
      const context = actor(request, reply)
      if (!context) return reply
      const params = parseInput(EdgeParams, request.params, reply, 'params')
      if (!params) return reply
      try {
        return createApiResponse(AgentSpecialistGraphSchema.parse(
          await removeAgentSpecialist(deps.prisma, context, params.agentId, params.specialistId),
        ))
      } catch (error) { return sendSpecialistError(reply, error) }
    },
  )
}
