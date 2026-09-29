import type { FastifyInstance, FastifyReply } from 'fastify'
import { buildVisibleAgentWhere } from '@nessie/db'
import {
  ClientsCommentAgentInputSchema,
  ClientsCommentAgentRecordSchema,
  ClientsCommentAgentSchema,
  ClientsRespondingAgentInputSchema,
  ClientsRespondingAgentRecordSchema,
  ClientsRespondingAgentSchema,
  ClientsRespondingAgentStopInputSchema,
  CommsEndpointAgentCandidatesSchema,
  type AuthorizedActionContext,
  type ClientsRespondingAgentInput,
} from '@nessie/schemas'
import {
  ClientsAgentError,
  listClientsAgentCandidates,
  listClientsCommentAgentCandidates,
  readClientsCommentAgent,
  readClientsRespondingAgent,
  setClientsCommentAgent,
  setClientsRespondingAgent,
  stopClientsCommentAgent,
  stopClientsRespondingAgent,
  TriggerConfigRefusalError,
} from '@nessie/team-admin'
import { z, type ZodType } from 'zod'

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

/** One of a channel's agents as its page reaches it: where, in what words, through which writer. */
type ChannelAgentRoutes = {
  /** `/api/comms/endpoints/:id/<segment>`, and its candidates at `<segment>-candidates`. */
  segment: 'agent' | 'comment-agent'
  recordSchema: ZodType<unknown>
  agentSchema: ZodType<unknown>
  inputSchema: ZodType<ClientsRespondingAgentInput>
  read: typeof readClientsRespondingAgent | typeof readClientsCommentAgent
  candidates: typeof listClientsAgentCandidates
  set: typeof setClientsRespondingAgent
  stop: typeof stopClientsRespondingAgent
}

const RESPONDING_AGENT: ChannelAgentRoutes = {
  segment: 'agent',
  recordSchema: ClientsRespondingAgentRecordSchema,
  agentSchema: ClientsRespondingAgentSchema,
  inputSchema: ClientsRespondingAgentInputSchema,
  read: readClientsRespondingAgent,
  candidates: listClientsAgentCandidates,
  set: setClientsRespondingAgent,
  stop: stopClientsRespondingAgent,
}

const COMMENT_AGENT: ChannelAgentRoutes = {
  segment: 'comment-agent',
  recordSchema: ClientsCommentAgentRecordSchema,
  agentSchema: ClientsCommentAgentSchema,
  inputSchema: ClientsCommentAgentInputSchema,
  read: readClientsCommentAgent,
  candidates: listClientsCommentAgentCandidates,
  set: setClientsCommentAgent,
  stop: stopClientsCommentAgent,
}

const registerChannelAgentRoutes = (app: FastifyInstance, deps: RouteDeps, routes: ChannelAgentRoutes): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  const actorFor = (
    request: Parameters<typeof requireActorContext>[0],
    reply: FastifyReply,
  ) => {
    const actor = requireActorContext(request, reply)
    return actor && requireUserActor(actor, reply) ? actor : null
  }
  const path = `/api/comms/endpoints/:id/${routes.segment}`

  app.get(path, async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const endpoint = await findManagedCommsEndpoint(prisma, actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    return createApiResponse(routes.recordSchema.parse(await routes.read(prisma, {
      organizationId: actor.tenant.organizationId, endpointId: endpoint.id, viewer: actor,
    })))
  })

  app.get(`${path}-candidates`, async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const endpoint = await findManagedCommsEndpoint(prisma, actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    return createApiResponse(CommsEndpointAgentCandidatesSchema.parse(await routes.candidates(prisma, {
      organizationId: actor.tenant.organizationId, endpointId: endpoint.id, viewerUserId: actor.actor.actorId,
    })))
  })

  app.put(path, async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(routes.inputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await findManagedCommsEndpoint(prisma, actor, params.id)
    if (!endpoint || !await agentNameable(deps, actor, input.agentId)) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint or agent not found')
    }
    try {
      return createApiResponse(routes.agentSchema.parse(await routes.set(prisma, {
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

  app.delete(path, async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(ClientsRespondingAgentStopInputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await findManagedCommsEndpoint(prisma, actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    try {
      return createApiResponse(await routes.stop(prisma, {
        organizationId: actor.tenant.organizationId,
        endpointId: endpoint.id,
        actor: { userId: actor.actor.actorId },
      }))
    } catch (error) {
      return refused(reply, error)
    }
  })
}

/**
 * A Clients channel's agents (docs/plans/2026-09-28-comms/event-triggers.md
 * §7–§8, C§6.2): the channel page's doorways to the `clients.customer_message`
 * trigger (`/agent`, the responding agent) and the `social.page_comment`
 * trigger (`/comment-agent`, the comment agent), each a second caller of the
 * Triggers page's own create and update. Every route is the endpoint
 * manager's; anybody else is told the channel does not exist.
 */
export const registerCustomerCommsEndpointAgentRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerChannelAgentRoutes(app, deps, RESPONDING_AGENT)
  registerChannelAgentRoutes(app, deps, COMMENT_AGENT)
}
