import type { FastifyInstance } from 'fastify'
import {
  AgentMessagePageSchema,
  AgentRunFailuresResponseSchema,
} from '@nessie/schemas'
import { canReadTemporaryDelegationRun } from '@nessie/team-admin'
import { z } from 'zod'

import {
  createApiResponse,
  parseRequest,
  sendApiError,
} from '../../../platform/http.js'
import { projectAgentLocalInferenceAvailability } from '../../inference/public.js'
import type { AgentsSectionDeps } from '../deps.js'
import { AgentMessageCursorError } from '../services/agent-message-cursor.js'
import {
  loadAgentActivity,
  loadAgentChildren,
  loadAgentMessages,
  loadAgentRunFailures,
  loadAgentStatus,
  loadRunToolCalls,
} from '../services/agents.js'

const AgentParamsSchema = z.object({ agentId: z.string().min(1) })
const AgentRunParamsSchema = z.object({
  agentId: z.string().min(1),
  runId: z.string().min(1),
})
const AgentMessagesQuerySchema = z.object({
  cursor: z.string().min(1).max(2048).optional(),
  direction: z.enum(['backward', 'forward']).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
})

export const registerAgentReadRoutes = (
  app: FastifyInstance,
  deps: Pick<
    AgentsSectionDeps,
    | 'authSecret'
    | 'createAgentVisibilityScope'
    | 'isAgentAccessibleToActor'
    | 'prisma'
    | 'requireActorContext'
  >,
): void => {
  const {
    prisma,
    requireActorContext,
    isAgentAccessibleToActor,
    createAgentVisibilityScope,
  } = deps

  app.get('/:agentId/status', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const parsed = parseRequest({ params: AgentParamsSchema }, request, reply)
    if (!parsed) return reply
    const { agentId } = parsed.params
    const visibility = createAgentVisibilityScope(actorContext)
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

  app.get('/:agentId/availability', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest({ params: AgentParamsSchema }, request, reply)
    if (!parsed) return reply
    const { agentId } = parsed.params
    if (!(await isAgentAccessibleToActor(actorContext, agentId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }
    return createApiResponse(await projectAgentLocalInferenceAvailability(prisma, {
      agentId,
      organizationId: actorContext.tenant.organizationId,
    }))
  })

  app.get('/:agentId/activity', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const parsed = parseRequest({ params: AgentParamsSchema }, request, reply)
    if (!parsed) return reply
    const { agentId } = parsed.params
    const visibility = createAgentVisibilityScope(actorContext)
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

  app.get('/:agentId/run-failures', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const parsed = parseRequest({ params: AgentParamsSchema }, request, reply)
    if (!parsed) return reply
    const { agentId } = parsed.params
    const visibility = createAgentVisibilityScope(actorContext)
    if (!(await isAgentAccessibleToActor(actorContext, agentId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    const failures = await loadAgentRunFailures(prisma, agentId, { visibility })
    return createApiResponse(AgentRunFailuresResponseSchema.parse({ failures }))
  })

  app.get('/:agentId/messages', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const parsed = parseRequest(
      { params: AgentParamsSchema, query: AgentMessagesQuerySchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { params: { agentId }, query } = parsed
    const visibility = createAgentVisibilityScope(actorContext)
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
        sendApiError(
          reply,
          400,
          'AGENT_MESSAGE_CURSOR_INVALID',
          'Invalid message history cursor',
          'query',
        )
        return reply
      }
      throw error
    }
    return createApiResponse(AgentMessagePageSchema.parse(page.data), page.meta)
  })

  app.get('/:agentId/children', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const parsed = parseRequest({ params: AgentParamsSchema }, request, reply)
    if (!parsed) return reply
    const { agentId } = parsed.params
    if (!(await isAgentAccessibleToActor(actorContext, agentId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    return createApiResponse(
      await loadAgentChildren(
        prisma,
        agentId,
        createAgentVisibilityScope(actorContext),
      ),
    )
  })

  app.get('/:agentId/runs/:runId/tools', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const parsed = parseRequest({ params: AgentRunParamsSchema }, request, reply)
    if (!parsed) return reply
    const { agentId, runId } = parsed.params
    const visibility = createAgentVisibilityScope(actorContext)
    if (!(await isAgentAccessibleToActor(actorContext, agentId))
      && !(await canReadTemporaryDelegationRun(prisma, actorContext, agentId, runId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    return createApiResponse(await loadRunToolCalls(prisma, agentId, runId, { visibility }))
  })
}
