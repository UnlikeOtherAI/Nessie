import type { FastifyInstance, FastifyReply } from 'fastify'
import { buildVisibleAgentWhere } from '@nessie/db'
import {
  ClientsRespondingAgentInputSchema,
  ClientsRespondingAgentRecordSchema,
  ClientsRespondingAgentSchema,
  ClientsRespondingAgentStopInputSchema,
  CommsEndpointAgentCandidatesSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  ClientsAgentError,
  listClientsAgentCandidates,
  readClientsRespondingAgent,
  setClientsRespondingAgent,
  stopClientsRespondingAgent,
  TriggerConfigRefusalError,
} from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { findManagedCommsEndpoint } from '../services/comms/endpoint-manager.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()

const refused = (reply: FastifyReply, error: unknown) => {
  if (error instanceof ClientsAgentError) {
    return sendApiError(reply, error.status, error.code, error.message, undefined, error.details)
  }
  // Any other field the install refused, relayed with every refusal.
  if (error instanceof TriggerConfigRefusalError) {
    return sendApiError(reply, 400, error.code, error.message, error.refusals[0]?.path, { refusals: error.refusals })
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
        buildVisibleAgentWhere({ organizationId, userId: actor.actor.actorId }),
        { organizationId, OR: [{ systemManaged: true }, { deletedAt: { not: null } }] },
      ],
    },
    select: { id: true },
  })
  return agent !== null
}

/**
 * A Clients channel's responding agent (docs/plans/2026-09-28-comms/event-triggers.md
 * §7, C§6.2): the channel page's doorway to the `clients.customer_message`
 * trigger, a second caller of the Triggers page's own create and update.
 * Every route is the endpoint manager's; anybody else is told the channel
 * does not exist.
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

  app.get('/api/comms/endpoints/:id/agent', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const endpoint = await findManagedCommsEndpoint(prisma, actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    return createApiResponse(ClientsRespondingAgentRecordSchema.parse(await readClientsRespondingAgent(prisma, {
      organizationId: actor.tenant.organizationId, endpointId: endpoint.id, viewer: actor,
    })))
  })

  app.get('/api/comms/endpoints/:id/agent-candidates', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const endpoint = await findManagedCommsEndpoint(prisma, actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    return createApiResponse(CommsEndpointAgentCandidatesSchema.parse(await listClientsAgentCandidates(prisma, {
      organizationId: actor.tenant.organizationId, endpointId: endpoint.id, viewerUserId: actor.actor.actorId,
    })))
  })

  app.put('/api/comms/endpoints/:id/agent', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(ClientsRespondingAgentInputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await findManagedCommsEndpoint(prisma, actor, params.id)
    if (!endpoint || !await agentNameable(deps, actor, input.agentId)) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint or agent not found')
    }
    try {
      return createApiResponse(ClientsRespondingAgentSchema.parse(await setClientsRespondingAgent(prisma, {
        organizationId: actor.tenant.organizationId,
        endpointId: endpoint.id,
        agentId: input.agentId,
        mode: input.mode,
        ...(input.instructions === undefined ? {} : { instructions: input.instructions }),
        actor: {
          userId: actor.actor.actorId,
          ...(actor.actionContext.uoaIdentity ? { uoaIdentity: actor.actionContext.uoaIdentity } : {}),
        },
      })))
    } catch (error) {
      return refused(reply, error)
    }
  })

  app.delete('/api/comms/endpoints/:id/agent', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(ClientsRespondingAgentStopInputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await findManagedCommsEndpoint(prisma, actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    try {
      return createApiResponse(await stopClientsRespondingAgent(prisma, {
        organizationId: actor.tenant.organizationId,
        endpointId: endpoint.id,
        actor: { userId: actor.actor.actorId },
      }))
    } catch (error) {
      return refused(reply, error)
    }
  })
}
