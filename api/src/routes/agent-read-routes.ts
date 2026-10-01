import { TeamScopeError } from '@nessie/db'
import { isAdminActor } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AgentModelOptionSchema, AgentRecordSchema } from '../contracts/agents.js'
import { AgentMessagePageSchema, AgentRunFailuresResponseSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  listAgentsForUser,
  loadAgentActivity,
  loadAgentChildren,
  loadAgentMessages,
  loadAgentRunFailures,
  loadAgentStatus,
  loadRunToolCalls,
} from '../services/agents.js'
import { AgentMessageCursorError } from '../services/agent-message-cursor.js'
import { countPausedPrivateAgents } from '../services/private-agent-lifecycle.js'
import {
  canReadTemporaryDelegationRun,
  ledgerAgentModelCatalogRequestHeaders,
  listAgentModelOptionsForUser,
} from '@nessie/team-admin'
import type { RouteDeps } from './types.js'
import { AgentModelTeamQuerySchema, resolveAgentModelTeam } from './agent-model-team.js'
import { projectAgentLocalInferenceAvailability } from '../services/local-inference-availability.js'
import { listLocalInferenceModelOptions } from '../services/local-inference-model-options.js'

const AgentMessagesQuerySchema = z.object({
  cursor: z.string().min(1).max(2048).optional(),
  direction: z.enum(['backward', 'forward']).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
})

export const registerAgentReadRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireOrgAdmin, isAgentAccessibleToActor, createAgentVisibilityScope } = deps


  app.get('/api/agents', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    // Owner OR admin: an admin manages everything they can see, so narrowing
    // the list to bound agents for them hid exactly the agents they are
    // entitled to place. The route that acts on the list agrees (the binding
    // routes below take `requireOrgAdmin`), which is the pairing Rule zero
    // asks for — a picker must offer what the route accepts.
    const isOrganizationAdmin = isAdminActor(actorContext)
    // `?scope=all` opts the Agents page into the read-only system tier (the
    // Personal Assistant and other `systemManaged` agents) so it can group them
    // under its Personal / Global tabs. Every other caller omits it and gets the
    // unchanged non-system list.
    const includeSystemManaged =
      (request.query as { scope?: string }).scope === 'all'
    const agents = await listAgentsForUser(
      prisma,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      isOrganizationAdmin,
      includeSystemManaged,
    )
    return createApiResponse(AgentRecordSchema.array().parse(agents))
  })


  // This is intentionally a count-only owner surface. The Members tree needs
  // to signal dormant private automation without turning private agents into
  // an organization-browsable directory.
  app.get('/api/agents/paused-private-count', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    try {
      const count = await countPausedPrivateAgents(prisma, actorContext.tenant.organizationId)
      return createApiResponse({ count })
    } catch (error) {
      if (!(error instanceof TeamScopeError)) throw error
      sendApiError(reply, 503, 'NOT_READY', 'The private automation lifecycle projection is unavailable.')
      return reply
    }
  })


  app.get('/api/agents/models', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const query = parseInput(AgentModelTeamQuerySchema, request.query, reply)
    if (!query) return reply

    const team = await resolveAgentModelTeam(deps, actorContext, reply, query.agentId)
    if (!team) return reply
    const { teamId } = team

    // Two independent sources: the deployment's Ledger catalogue and this
    // person's own linked subscriptions. A Ledger failure must not hide the
    // subscriptions — that would take away the one option still able to run —
    // so the composer resolves them separately and only reports the Ledger
    // error when it produced nothing at all.
    const effectiveUserId = actorContext.actionContext.effectiveUserId ?? actorContext.actor.actorId
    const [{ ledgerError, options }, localOptions] = await Promise.all([
      listAgentModelOptionsForUser(prisma, {
        subscriptionSecrets: deps.subscriptionSecrets,
        config: deps.config.model,
        ...(process.env.LEDGER_PUBLIC_URL
          ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL }
          : {}),
        organizationId: actorContext.tenant.organizationId,
        requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
          actorContext,
          ledgerIdentity: deps.ledgerIdentity,
        }),
        teamId,
        userId: effectiveUserId,
      }),
      listLocalInferenceModelOptions(prisma, {
        organizationId: actorContext.tenant.organizationId,
        teamId,
        userId: effectiveUserId,
      }),
    ])
    if (ledgerError && options.length === 0 && localOptions.length === 0) {
      return reply.code(503).send({
        error: { code: ledgerError.code, message: ledgerError.message },
      })
    }
    return createApiResponse(AgentModelOptionSchema.array().parse([...localOptions, ...options]))
  })


  app.get('/api/agents/:agentId/status', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId } = request.params as { agentId: string }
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


  app.get('/api/agents/:agentId/availability', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { agentId } = request.params as { agentId: string }
    if (!(await isAgentAccessibleToActor(actorContext, agentId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }
    return createApiResponse(await projectAgentLocalInferenceAvailability(prisma, {
      agentId,
      organizationId: actorContext.tenant.organizationId,
    }))
  })


  app.get('/api/agents/:agentId/activity', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId } = request.params as { agentId: string }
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


  app.get('/api/agents/:agentId/run-failures', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId } = request.params as { agentId: string }
    const visibility = createAgentVisibilityScope(actorContext)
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
        createAgentVisibilityScope(actorContext),
      ),
    )
  })


  app.get('/api/agents/:agentId/runs/:runId/tools', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId, runId } = request.params as { agentId: string; runId: string }
    const visibility = createAgentVisibilityScope(actorContext)
    if (!(await isAgentAccessibleToActor(actorContext, agentId))
      && !(await canReadTemporaryDelegationRun(prisma, actorContext, agentId, runId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    return createApiResponse(await loadRunToolCalls(prisma, agentId, runId, { visibility }))
  })
}
