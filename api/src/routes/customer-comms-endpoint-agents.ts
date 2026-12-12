import type { FastifyInstance, FastifyReply } from 'fastify'
import { PreparedUoaReadExpired } from '@nessie/runtime'
import {
  CommsAccountActivitySchema, CommsActivityHistorySchema, PaginationParamsSchema,
  CommsEndpointAgentInputSchema,
} from '@nessie/schemas'
import { CommsEndpointAgentError } from '@nessie/team-admin'
import { z } from 'zod'

import { listCommsActivityHistory } from '../services/comms/activity-history.js'
import { loadCommsAccountActivity } from '../services/comms/account-activity.js'
import { createCommsEndpointAgentAccess } from '../services/comms/endpoint-agent-access.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const AgentParamsSchema = z.object({ id: z.string().uuid(), agentId: z.string().uuid() }).strict()
const AgentIdParamsSchema = z.object({ agentId: z.string().uuid() }).strict()
const RemoveInputSchema = z.object({ remove: z.literal(true) }).strict()

const refused = (reply: FastifyReply, error: unknown) => {
  if (error instanceof PreparedUoaReadExpired
    || error instanceof Error && error.message === 'UOA_AUTHORIZATION_UNAVAILABLE') {
    return sendApiError(reply, 503, 'AUTHORIZATION_UNAVAILABLE', 'Account authority must be refreshed. Try again.')
  }
  if (error instanceof Error && error.message === 'UOA_AUTHORIZATION_DENIED') {
    return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
  }
  if (error instanceof CommsEndpointAgentError) {
    return sendApiError(reply, error.status, error.code, error.message, undefined, error.details)
  }
  throw error
}

/**
 * The agents on a Clients channel (docs/plans/2026-09-28-comms/meta-channel-agents.md
 * §2), and the channels one agent is on. Every channel route is the endpoint
 * manager's; anybody else is told the channel does not exist. The one writer
 * is `setCommsEndpointAgentAccess`, reached through the same service the MCP
 * tools call (`createCommsEndpointAgentAccess`).
 */
export const registerCustomerCommsEndpointAgentRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  const access = createCommsEndpointAgentAccess(deps)
  const actorFor = (
    request: Parameters<typeof requireActorContext>[0],
    reply: FastifyReply,
  ) => {
    const actor = requireActorContext(request, reply)
    return actor && requireUserActor(actor, reply) ? actor : null
  }

  app.get('/api/v1/comms/endpoints/:id/activity/threads', async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(IdParamsSchema, request.params, reply, 'params')
    const query = params && parseInput(PaginationParamsSchema, request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    const history = await listCommsActivityHistory(prisma, actor, params.id, query)
    if (!history) return sendApiError(reply, 404, 'NOT_FOUND', 'Account activity not found')
    return createApiResponse(CommsActivityHistorySchema.parse(history.data), history.meta)
  })

  app.get('/api/v1/comms/endpoints/:id/activity', async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(IdParamsSchema, request.params, reply, 'params')
    const query = params && parseInput(z.object({ thread: z.string().uuid().optional() }).strict(),
      request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    const activity = await loadCommsAccountActivity(prisma, actor, params.id, query.thread)
    if (!activity) return sendApiError(reply, 404, 'NOT_FOUND', 'Account activity not found')
    return createApiResponse(CommsAccountActivitySchema.parse(activity))
  })

  app.get('/api/v1/comms/endpoints/:id/agents', async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!actor || !params) return reply
    try {
      return createApiResponse(await access.list(actor, params.id))
    } catch (error) {
      return refused(reply, error)
    }
  })

  app.get('/api/v1/comms/endpoints/:id/agent-candidates', async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!actor || !params) return reply
    try {
      return createApiResponse(await access.candidates(actor, params.id))
    } catch (error) {
      return refused(reply, error)
    }
  })

  app.put('/api/v1/comms/endpoints/:id/agents/:agentId', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(AgentParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsEndpointAgentInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      return createApiResponse(await access.set(actor, params.id, params.agentId, input))
    } catch (error) {
      return refused(reply, error)
    }
  })

  app.delete('/api/v1/comms/endpoints/:id/agents/:agentId', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(AgentParamsSchema, request.params, reply, 'params')
    const input = parseInput(RemoveInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      return createApiResponse(await access.remove(actor, params.id, params.agentId))
    } catch (error) {
      return refused(reply, error)
    }
  })

  // The agent's page: every Clients channel it is on in the selected team.
  app.get('/api/v1/comms/agents/:agentId/clients-channels', async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(AgentIdParamsSchema, request.params, reply, 'params')
    if (!actor || !params) return reply
    try {
      return createApiResponse(await access.agentChannels(actor, params.agentId))
    } catch (error) {
      return refused(reply, error)
    }
  })
}
