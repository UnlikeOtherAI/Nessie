import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { AgentIdSchema, ChannelIdSchema } from '@nessie/schemas'
import { loadAgentConversationSuggestions } from '@nessie/team-admin'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

export const registerAgentConversationSuggestionRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/agents/:agentId/conversation-suggestions', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(z.object({ agentId: AgentIdSchema }), request.params, reply)
    const query = parseInput(z.object({ channelId: ChannelIdSchema }), request.query, reply)
    if (!params || !query) return reply
    reply.header('Cache-Control', 'no-store')
    // The stored questions only: fresh ones are made by the worker
    // (`agent.home_suggestions`), and the home's poll picks them up.
    const result = await loadAgentConversationSuggestions({
      prisma: deps.prisma, generationAvailable: deps.sharedModelClient !== null,
    }, {
      ...params, ...query,
      organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
      projectId: actor.tenant.projectId ?? null, userId: actor.actor.actorId,
      ...(actor.actionContext.uoaIdentity ? { uoaIdentity: actor.actionContext.uoaIdentity } : {}),
    })
    if (!result) {
      sendApiError(reply, 404, 'AGENT_HOME_NOT_FOUND', 'Agent conversation home not found')
      return reply
    }
    return createApiResponse(result)
  })
}
