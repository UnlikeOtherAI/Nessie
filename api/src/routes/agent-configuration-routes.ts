import { AgentCoreConflictError } from '@nessie/knowledge'
import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { AgentRecordSchema, UpdateAgentBodySchema } from '../contracts/agents.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { updateAgentForPerson } from '../services/agent-configuration.js'
import {
  sendAgentEditAuthorityError,
  sendAgentManagementError,
  sendAgentModelCatalogError,
  sendAgentModelSelectionError,
  sendProtectedPolicyError,
} from './agent-route-errors.js'
import type { RouteDeps } from './types.js'
import type { createKnowledgeAccess } from './knowledge-base-access.js'

export const registerAgentConfigurationRoutes = (
  app: FastifyInstance, deps: RouteDeps, coreKnowledge: ReturnType<typeof createKnowledgeAccess>,
): void => {
  const { requireActorContext } = deps

  app.put('/api/v1/agents/:agentId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(UpdateAgentBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const { agentId } = routeParams(request.params, 'agentId')
    let agent
    try {
      // The one function the MCP `nessie_agent_update` tool calls too.
      agent = await updateAgentForPerson(deps, coreKnowledge, actorContext, agentId, body)
    } catch (error) {
      if (error instanceof AgentCoreConflictError) return sendApiError(reply, 409, error.code, error.message)
      if (sendAgentEditAuthorityError(reply, error)) return reply
      if (sendProtectedPolicyError(reply, error)) return reply
      if (sendAgentManagementError(reply, error)) return reply
      if (sendAgentModelCatalogError(reply, error)) return reply
      if (sendAgentModelSelectionError(reply, error)) return reply
      throw error
    }
    if (!agent) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    return createApiResponse(AgentRecordSchema.parse(agent))
  })
}
