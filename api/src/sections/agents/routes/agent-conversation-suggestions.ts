import type { FastifyInstance } from 'fastify'
import { attributionFromActorContext } from '@nessie/runtime'
import { AgentIdSchema, ChannelIdSchema } from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseRequest, sendApiError } from '../../../platform/http.js'
import type { AgentsSectionDeps } from '../deps.js'
import { loadAgentConversationSuggestions } from '../services/agent-conversation-suggestions.js'

const ParamsSchema = z.object({ agentId: AgentIdSchema })
const QuerySchema = z.object({ channelId: ChannelIdSchema })

export const registerAgentConversationSuggestionRoutes = (
  app: FastifyInstance,
  deps: Pick<
    AgentsSectionDeps,
    'prisma' | 'requireActorContext' | 'requireUserActor' | 'sharedModelClient'
  >,
): void => {
  app.get('/:agentId/conversation-suggestions', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const parsed = parseRequest({ params: ParamsSchema, query: QuerySchema }, request, reply)
    if (!parsed) return reply
    reply.header('Cache-Control', 'no-store')
    const result = await loadAgentConversationSuggestions({
      prisma: deps.prisma, modelClient: deps.sharedModelClient,
    }, {
      ...parsed.params, ...parsed.query,
      organizationId: actor.tenant.organizationId, userId: actor.actor.actorId,
      usage: attributionFromActorContext(actor, { systemComponent: 'agent-home-suggestions' }),
    })
    if (!result) {
      sendApiError(reply, 404, 'AGENT_HOME_NOT_FOUND', 'Agent conversation home not found')
      return reply
    }
    return createApiResponse(result)
  })
}
