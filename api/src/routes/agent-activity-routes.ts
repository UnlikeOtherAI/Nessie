import { routeParams } from '../lib/request-input.js'
import { selectedTeamIdOf } from '@nessie/db'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AgentMessagePageSchema, AgentRunFailuresResponseSchema } from '@nessie/schemas'
import { isAgentAccessibleToActor as isAgentReachable, resolveOriginalActorEntitlements } from '@nessie/runtime'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  loadAgentActivity,
  loadAgentChildren,
  loadAgentMessages,
  loadAgentRunFailures,
  loadAgentStatus,
  loadRunToolCalls,
} from '../services/agents.js'
import { AgentMessageCursorError } from '../services/agent-message-cursor.js'
import { countPausedPrivateAgents } from '../services/private-agent-lifecycle.js'
import { canReadTemporaryDelegationRun, isAgentVisibleForConversations } from '@nessie/team-admin'
import type { RouteDeps } from './types.js'
import { projectAgentLocalInferenceAvailability } from '../services/local-inference-availability.js'

const AgentMessagesQuerySchema = z.object({
  cursor: z.string().min(1).max(2048).optional(),
  direction: z.enum(['backward', 'forward']).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
})

export const registerAgentPrivateCountRoutes = (
  app: FastifyInstance, deps: RouteDeps,
): void => {
  const { prisma, requireActorContext, requireOrgAdmin } = deps

  // This is intentionally a count-only owner surface. The Members tree needs
  // to signal dormant private automation without turning private agents into
  // an organization-browsable directory.
  app.get('/api/v1/agents/paused-private-count', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const count = await countPausedPrivateAgents(
      prisma,
      actorContext.tenant.organizationId,
    )
    return createApiResponse({ count })
  })
}

export const registerAgentActivityRoutes = (
  app: FastifyInstance, deps: RouteDeps,
): void => {
  const { prisma, requireActorContext, isAgentAccessibleToActor, createAgentVisibilityScope } = deps

  app.get('/api/v1/agents/:agentId/status', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId } = routeParams(request.params, 'agentId')
    const visibility = await createAgentVisibilityScope(actorContext)
    if (!(await isAgentAccessibleToActor(actorContext, agentId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    const status = await loadAgentStatus(prisma, agentId, { visibility })
    if (!status) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    return createApiResponse(status)
  })

  app.get('/api/v1/agents/:agentId/availability', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { agentId } = routeParams(request.params, 'agentId')
    // A person's system-managed assistant is absent from the ordinary agent
    // predicate, but its own DM admits the same reader to its conversations.
    // Availability projects only this reader's selected-team inference grant.
    // Both checks decide for the person asking, from the request's own admitted authority.
    const liveEntitlements = await resolveOriginalActorEntitlements(prisma, actorContext)
    const visible = await isAgentReachable(prisma, actorContext, agentId, liveEntitlements)
      || (actorContext.actor.actorType === 'user'
        && await isAgentVisibleForConversations(prisma, {
          agentId,
          liveEntitlements,
          organizationId: actorContext.tenant.organizationId,
          teamId: selectedTeamIdOf(actorContext.tenant),
          uoaIdentity: actorContext.actionContext.uoaIdentity,
          userId: actorContext.actor.actorId,
        }))
    if (!visible) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }
    return createApiResponse(await projectAgentLocalInferenceAvailability(prisma, { humanAuthority: deps.humanAuthority,
      agentId, organizationId: actorContext.tenant.organizationId, config: deps.config,
      callerUserId: actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null,
      selectedTeamId: selectedTeamIdOf(actorContext.tenant),
    }))
  })

  app.get('/api/v1/agents/:agentId/activity', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId } = routeParams(request.params, 'agentId')
    const visibility = await createAgentVisibilityScope(actorContext)
    if (!(await isAgentAccessibleToActor(actorContext, agentId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    const activity = await loadAgentActivity(prisma, agentId, { visibility })
    if (!activity) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    return createApiResponse(activity)
  })

  app.get('/api/v1/agents/:agentId/run-failures', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId } = routeParams(request.params, 'agentId')
    const visibility = await createAgentVisibilityScope(actorContext)
    if (!(await isAgentAccessibleToActor(actorContext, agentId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    const failures = await loadAgentRunFailures(prisma, agentId, { visibility })
    return createApiResponse(AgentRunFailuresResponseSchema.parse({ failures }))
  })

  app.get('/api/v1/agents/:agentId/messages', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId } = routeParams(request.params, 'agentId')
    const query = parseInput(AgentMessagesQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const visibility = await createAgentVisibilityScope(actorContext)
    if (!(await isAgentAccessibleToActor(actorContext, agentId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    let page
    try {
      page = await loadAgentMessages(prisma, agentId, {
        cursor: query.cursor,
        cursorSecret: deps.authSecret,
        direction: query.direction,
        limit: query.limit ?? 25,
        visibility,
      })
    } catch (error) {
      if (error instanceof AgentMessageCursorError) {
        sendApiError(reply, 400, 'AGENT_MESSAGE_CURSOR_INVALID', 'Invalid message history cursor', 'query')
        return reply
      }
      throw error
    }
    return createApiResponse(AgentMessagePageSchema.parse(page.data), page.meta)
  })

  app.get('/api/v1/agents/:agentId/children', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId } = routeParams(request.params, 'agentId')
    if (!(await isAgentAccessibleToActor(actorContext, agentId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    return createApiResponse(
      await loadAgentChildren(
        prisma,
        agentId,
        await createAgentVisibilityScope(actorContext),
      ),
    )
  })

  app.get('/api/v1/agents/:agentId/runs/:runId/tools', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId, runId } = routeParams(request.params, 'agentId', 'runId')
    const visibility = await createAgentVisibilityScope(actorContext)
    if (!(await isAgentAccessibleToActor(actorContext, agentId))
      && !(await canReadTemporaryDelegationRun(prisma, actorContext, agentId, runId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    return createApiResponse(await loadRunToolCalls(prisma, agentId, runId, { visibility }))
  })
}
