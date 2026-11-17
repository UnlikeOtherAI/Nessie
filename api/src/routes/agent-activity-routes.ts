import { selectedTeamIdOf } from '@nessie/db'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AgentMessagePageSchema, AgentRunFailuresResponseSchema, type AuthorizedActionContext } from '@nessie/schemas'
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
import { AgentPageReadRefusal, agentNotFound, type AgentPageRead } from './agent-page-read.js'
import { countPausedPrivateAgents } from '../services/private-agent-lifecycle.js'
import { canReadTemporaryDelegationRun, isAgentVisibleForConversations } from '@nessie/team-admin'
import type { RouteDeps } from './types.js'
import { projectAgentLocalInferenceAvailability, projectAgentLocalInferenceAvailabilities } from '../services/local-inference-availability.js'

  // One agent's local-inference availability for this reader, or null when
  // the reader cannot reach it — the same answer for one row or a page of them.
const canReadAvailability = async (
    deps: RouteDeps,
    actorContext: AuthorizedActionContext, agentId: string,
    liveEntitlements: Awaited<ReturnType<typeof resolveOriginalActorEntitlements>>,
    knownAccessible?: boolean,
    knownHomeConversation?: boolean,
  ) => {
    // A person's system-managed assistant is absent from the ordinary agent
    // predicate, but its own DM admits the same reader to its conversations.
    // Availability projects only this reader's selected-team inference grant.
    // Both checks decide for the person asking, from the request's own admitted authority.
    const visible = (knownAccessible ?? await isAgentReachable(deps.prisma, actorContext, agentId, liveEntitlements))
      || (actorContext.actor.actorType === 'user'
        && (knownHomeConversation ?? await isAgentVisibleForConversations(deps.prisma, {
          agentId,
          liveEntitlements,
          organizationId: actorContext.tenant.organizationId,
          teamId: selectedTeamIdOf(actorContext.tenant),
          uoaIdentity: actorContext.actionContext.uoaIdentity,
          userId: actorContext.actor.actorId,
        })))
    return visible
  }

export const readAgentAvailability = async (
    deps: RouteDeps,
    actorContext: AuthorizedActionContext, agentId: string,
    liveEntitlements: Awaited<ReturnType<typeof resolveOriginalActorEntitlements>>,
    read?: AgentPageRead,
  ) => {
    const agent = read ? await read.agentFacts() : null
    if (!await canReadAvailability(deps, actorContext, agentId, liveEntitlements,
      read ? await read.accessible() : undefined,
      agent?.systemManaged ? agent.homeConversationVisible : undefined)) return null
    if (read) {
      const answer = await projectAgentLocalInferenceAvailabilities(deps.prisma, {
        agentIds: [agentId], entitledAgents: agent ? [agent] : [],
        organizationId: actorContext.tenant.organizationId, config: deps.config, humanAuthority: deps.humanAuthority,
        callerUserId: actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null,
        selectedTeamId: selectedTeamIdOf(actorContext.tenant),
      })
      return answer[agentId] ?? null
    }
    return projectAgentLocalInferenceAvailability(deps.prisma, { humanAuthority: deps.humanAuthority,
      agentId, organizationId: actorContext.tenant.organizationId, config: deps.config,
      callerUserId: actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null,
      selectedTeamId: selectedTeamIdOf(actorContext.tenant),
    })
  }


export const readAgentRunningStatus = async (deps: RouteDeps, actor: AuthorizedActionContext,
  agentId: string, read?: AgentPageRead) => {
  const visibility = await (read?.visibility() ?? deps.createAgentVisibilityScope(actor))
  if (!await (read?.accessible() ?? deps.isAgentAccessibleToActor(actor, agentId))) agentNotFound()
  const agent = read ? await read.agentFacts() : null
  return await loadAgentStatus(deps.prisma, agentId, { visibility,
    ...(read && agent ? { prepared: { agent, activity: await read.activityFacts() } } : {}),
  }) ?? agentNotFound()
}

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
  app.get('/api/agents/paused-private-count', async (request, reply) => {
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

  app.get('/api/agents/:agentId/status', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId } = request.params as { agentId: string }
    try { return createApiResponse(await readAgentRunningStatus(deps, actorContext, agentId)) }
    catch (error) {
      if (!(error instanceof AgentPageReadRefusal)) throw error
      const failure = error.failure
      return sendApiError(reply, failure.status, failure.code, failure.message)
    }
  })

  // A page of agents asks once instead of once per row. Agents the reader
  // cannot reach are absent from the answer, never reported offline.
  app.get('/api/agents/availability', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(z.object({
      ids: z.string().transform((value) => [...new Set(value.split(','))])
        .pipe(z.array(z.string().uuid()).min(1).max(100)),
    }), request.query, reply)
    if (!query) return reply
    const liveEntitlements = await resolveOriginalActorEntitlements(prisma, actorContext)
    const visible = await Promise.all(query.ids.map(async agentId =>
      await canReadAvailability(deps, actorContext, agentId, liveEntitlements) ? agentId : null))
    const availability = await projectAgentLocalInferenceAvailabilities(prisma, {
      agentIds: visible.filter((id): id is string => id !== null),
      organizationId: actorContext.tenant.organizationId, config: deps.config, humanAuthority: deps.humanAuthority,
      callerUserId: actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null,
      selectedTeamId: selectedTeamIdOf(actorContext.tenant),
    })
    return createApiResponse(availability)
  })

  app.get('/api/agents/:agentId/availability', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { agentId } = request.params as { agentId: string }
    const availability = await readAgentAvailability(deps, actorContext, agentId,
      await resolveOriginalActorEntitlements(prisma, actorContext))
    if (!availability) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }
    return createApiResponse(availability)
  })

  app.get('/api/agents/:agentId/activity', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId } = request.params as { agentId: string }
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

  app.get('/api/agents/:agentId/run-failures', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId } = request.params as { agentId: string }
    const visibility = await createAgentVisibilityScope(actorContext)
    if (!(await isAgentAccessibleToActor(actorContext, agentId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    const failures = await loadAgentRunFailures(prisma, agentId, { visibility })
    return createApiResponse(AgentRunFailuresResponseSchema.parse({ failures }))
  })

  app.get('/api/agents/:agentId/messages', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId } = request.params as { agentId: string }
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

  app.get('/api/agents/:agentId/children', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId } = request.params as { agentId: string }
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

  app.get('/api/agents/:agentId/runs/:runId/tools', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId, runId } = request.params as { agentId: string; runId: string }
    const visibility = await createAgentVisibilityScope(actorContext)
    if (!(await isAgentAccessibleToActor(actorContext, agentId))
      && !(await canReadTemporaryDelegationRun(prisma, actorContext, agentId, runId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    return createApiResponse(await loadRunToolCalls(prisma, agentId, runId, { visibility }))
  })
}
