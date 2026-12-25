import { AgentMemberConversationsSchema, AgentMemberConversationsUpdateSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { AgentMemberConversationsError, setAgentMemberConversations } from '../services/agent-member-conversations.js'
import type { RouteDeps } from './types.js'

/**
 * `PUT /api/v1/agents/:agentId/member-conversations`: an admin opens a shared
 * agent to the people of its team, or closes it
 * (docs/standards/agent-member-conversations.md). Thin: authenticate, parse,
 * call the one function, map its refusal. The team is the session's.
 */

const ParamsSchema = z.object({ agentId: z.string().uuid() }).strict()

export const registerAgentMemberConversationRoutes = (
  app: FastifyInstance,
  deps: Pick<RouteDeps, 'prisma' | 'realtimeHub' | 'requireActorContext'>,
): void => {
  app.put('/api/v1/agents/:agentId/member-conversations', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(ParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(AgentMemberConversationsUpdateSchema, request.body, reply)
    if (!body) return reply
    try {
      return createApiResponse(AgentMemberConversationsSchema.parse(
        await setAgentMemberConversations(deps, actor, { agentId: params.agentId, allowed: body.allowed }),
      ))
    } catch (error) {
      if (!(error instanceof AgentMemberConversationsError)) throw error
      sendApiError(reply, error.statusCode, error.code, error.message)
      return reply
    }
  })
}
