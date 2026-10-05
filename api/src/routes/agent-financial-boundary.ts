import type { FastifyInstance } from 'fastify'
import { agentRealtimeScopes } from '@nessie/db'
import { parseAgentId } from '@nessie/schemas'
import { FinancialBoundaryPermanentError } from '@nessie/team-admin'

import { AgentFinancialBoundaryBodySchema, AgentRecordSchema } from '../contracts/agents.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { setAgentFinancialBoundary } from '../services/agent-financial-boundary.js'
import { sendAgentEditAuthorityError } from './agent-route-errors.js'
import type { RouteDeps } from './types.js'

/**
 * `PUT /api/agents/:agentId/financial-boundary` — make an agent drafts only
 * (docs/standards/financial-boundary.md). Its own module because
 * `routes/agents.ts` is past the file-size cap.
 *
 * Answers the agent record. 404 `AGENT_NOT_FOUND` for an agent the caller
 * cannot reach; 403 with the edit-authority code for one they may not edit,
 * a Nessie-managed agent included; 409 `FINANCIAL_BOUNDARY_PERMANENT` for
 * `{ boundary: 'none' }` on an agent that is drafts only. Turning it on twice
 * changes nothing and answers 200 again.
 */
export const registerAgentFinancialBoundaryRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { isAgentAccessibleToActor, prisma, realtimeHub, requireActorContext, requireUserActor } = deps

  app.put('/api/agents/:agentId/financial-boundary', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const body = parseInput(AgentFinancialBoundaryBodySchema, request.body, reply)
    if (!body) return reply

    const { agentId } = request.params as { agentId: string }
    let outcome: Awaited<ReturnType<typeof setAgentFinancialBoundary>>
    try {
      outcome = await setAgentFinancialBoundary(prisma, actorContext, {
        agentId,
        boundary: body.boundary,
        isAccessible: () => isAgentAccessibleToActor(actorContext, agentId),
      })
    } catch (error) {
      if (sendAgentEditAuthorityError(reply, error)) return reply
      if (error instanceof FinancialBoundaryPermanentError) {
        sendApiError(reply, 409, error.code, error.message)
        return reply
      }
      throw error
    }
    if (outcome.kind === 'not_found') {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }
    // `agent.updated`, the kind every client already handles, never a new one.
    if (outcome.changed) {
      await realtimeHub.publishWs(
        await agentRealtimeScopes(prisma, { agentId, organizationId: actorContext.tenant.organizationId }),
        { data: { agentId: parseAgentId(agentId) }, event: 'agent.updated' },
      )
    }
    return createApiResponse(AgentRecordSchema.parse(outcome.agent))
  })
}
