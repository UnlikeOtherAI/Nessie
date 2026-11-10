import type { FastifyInstance, FastifyReply } from 'fastify'
import { buildVisibleAgentWhere } from '@nessie/db'
import { PreparedUoaReadExpired, prepareUoaEntitlementRead, resolveLiveEntitlementDecision } from '@nessie/runtime'
import {
  CommsAccountActivitySchema, CommsActivityHistorySchema, PaginationParamsSchema,
  CommsEndpointAgentCandidatesSchema,
  CommsEndpointAgentInputSchema,
  CommsEndpointAgentsSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  CommsEndpointAgentError,
  authorizeCommsEndpointReader,
  findAgentChannelRole,
  listCommsEndpointAgentCandidates,
  listCommsEndpointAgents,
  setCommsEndpointAgentAccess,
} from '@nessie/team-admin'
import { z } from 'zod'

import { listCommsActivityHistory } from '../services/comms/activity-history.js'
import { loadCommsAccountActivity } from '../services/comms/account-activity.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { findManagedCommsEndpoint } from '../services/comms/endpoint-manager.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const AgentParamsSchema = z.object({ id: z.string().uuid(), agentId: z.string().uuid() }).strict()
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
 * Whether the viewer may name this agent here: one they may see, or an agent
 * of the organisation that is plainly ineligible — system-managed or archived
 * — which the writer then refuses in words rather than as not found.
 */
const agentNameable = async (deps: RouteDeps, actor: AuthorizedActionContext, agentId: string) => {
  const organizationId = actor.tenant.organizationId
  const agent = await deps.prisma.agent.findFirst({
    where: {
      id: agentId,
      OR: [
        buildVisibleAgentWhere({ organizationId, teamId: actor.tenant.teamId ?? null, userId: actor.actor.actorId }),
        { organizationId, OR: [{ systemManaged: true }, { deletedAt: { not: null } }] },
      ],
    },
    select: { id: true },
  })
  return agent !== null
}

/**
 * The agents on a Clients channel (docs/plans/2026-09-28-comms/meta-channel-agents.md
 * §2). Every route is the endpoint manager's; anybody else is told the channel
 * does not exist. The one writer is `setCommsEndpointAgentAccess`.
 */
export const registerCustomerCommsEndpointAgentRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  const actorFor = (
    request: Parameters<typeof requireActorContext>[0],
    reply: FastifyReply,
  ) => {
    const actor = requireActorContext(request, reply)
    return actor && requireUserActor(actor, reply) ? actor : null
  }

  app.get('/api/comms/endpoints/:id/activity/threads', async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(IdParamsSchema, request.params, reply, 'params')
    const query = params && parseInput(PaginationParamsSchema, request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    const history = await listCommsActivityHistory(prisma, actor, params.id, query)
    if (!history) return sendApiError(reply, 404, 'NOT_FOUND', 'Account activity not found')
    return createApiResponse(CommsActivityHistorySchema.parse(history.data), history.meta)
  })

  app.get('/api/comms/endpoints/:id/activity', async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(IdParamsSchema, request.params, reply, 'params')
    const query = params && parseInput(z.object({ thread: z.string().uuid().optional() }).strict(),
      request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    const activity = await loadCommsAccountActivity(prisma, actor, params.id, query.thread)
    if (!activity) return sendApiError(reply, 404, 'NOT_FOUND', 'Account activity not found')
    return createApiResponse(CommsAccountActivitySchema.parse(activity))
  })

  app.get('/api/comms/endpoints/:id/agents', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const endpoint = await findManagedCommsEndpoint(prisma, actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    return createApiResponse(CommsEndpointAgentsSchema.parse(await listCommsEndpointAgents(prisma, {
      organizationId: actor.tenant.organizationId, endpointId: endpoint.id,
      viewerUserId: actor.actor.actorId,
    }, { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver })))
  })

  app.get('/api/comms/endpoints/:id/agent-candidates', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const endpoint = await findManagedCommsEndpoint(prisma, actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    return createApiResponse(CommsEndpointAgentCandidatesSchema.parse(await listCommsEndpointAgentCandidates(prisma, {
      organizationId: actor.tenant.organizationId, endpointId: endpoint.id,
      teamId: actor.tenant.teamId ?? null, viewerUserId: actor.actor.actorId,
    })))
  })

  app.put('/api/comms/endpoints/:id/agents/:agentId', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(AgentParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsEndpointAgentInputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await findManagedCommsEndpoint(prisma, actor, params.id)
    if (!endpoint || !await agentNameable(deps, actor, params.agentId)) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint or agent not found')
    }
    try {
      const principal = { organizationId: actor.tenant.organizationId, userId: actor.actor.actorId,
        uoaIdentity: actor.actionContext.uoaIdentity }
      const entitlementDeps = { assuranceResolver: deps.uoaAssuranceResolver }
      const proof = endpoint.provider === 'email'
        ? await prepareUoaEntitlementRead(prisma, principal, entitlementDeps) : null
      const readerAuthority: Parameters<typeof authorizeCommsEndpointReader>[3] = (client) =>
        resolveLiveEntitlementDecision(client, principal, { ...entitlementDeps, preparedUoaRead: proof })
      return createApiResponse(await setCommsEndpointAgentAccess(prisma, {
        organizationId: actor.tenant.organizationId,
        endpointId: endpoint.id,
        agentId: params.agentId,
        mode: input.mode,
        ...(input.questionChannelId !== undefined ? { questionChannelId: input.questionChannelId } : {}),
        actorUserId: actor.actor.actorId, sourceActor: actor,
        ...(endpoint.provider === 'email' ? { readerAuthority, authorize: async (tx, locked) => {
          if (locked.teamId !== actor.tenant.teamId) return false
          const current = await authorizeCommsEndpointReader(tx as typeof prisma, locked.id,
            actor.actor.actorId, readerAuthority)
          if (current === 'unavailable') throw new Error('UOA_AUTHORIZATION_UNAVAILABLE')
          return current === 'allowed'
        } } : {}),
      }))
    } catch (error) {
      return refused(reply, error)
    }
  })

  app.delete('/api/comms/endpoints/:id/agents/:agentId', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(AgentParamsSchema, request.params, reply, 'params')
    const input = parseInput(RemoveInputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await findManagedCommsEndpoint(prisma, actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint or agent not found')
    // An agent already on the channel can always be taken off it, whoever
    // may see it now; any other agent must be one the manager may see.
    const onChannel = await findAgentChannelRole(prisma, { endpointId: endpoint.id, agentId: params.agentId })
    if (!onChannel && !await agentNameable(deps, actor, params.agentId)) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint or agent not found')
    }
    try {
      await setCommsEndpointAgentAccess(prisma, {
        organizationId: actor.tenant.organizationId,
        endpointId: endpoint.id,
        agentId: params.agentId,
        mode: null,
        actorUserId: actor.actor.actorId, sourceActor: actor,
      })
      return createApiResponse({ removed: true })
    } catch (error) {
      return refused(reply, error)
    }
  })
}
