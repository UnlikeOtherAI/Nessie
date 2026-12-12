import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  CommsConversationTicketsSchema,
  CommsTicketDraftInputSchema,
  CreateCommsConversationTicketSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { taskEventOriginFor } from '../../lib/task-event-origin.js'
import { CommsTicketError } from '../../services/comms/conversation-ticket-context.js'
import { createConversationTicketActions } from '../../services/comms/conversation-ticket-actions.js'
import { listConversationTickets } from '../../services/comms/conversation-tickets.js'
import { requireMailMutationRequest } from '../connected-mail-route-context.js'
import type { RouteDeps } from '../types.js'

/*
 * Create a ticket from a Clients conversation
 * (docs/standards/clients-conversation-tickets.md): a draft the person reviews,
 * the create that links it, and the conversation's tickets.
 */

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()

const ticketError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof CommsTicketError)) return false
  sendApiError(reply, error.status, error.code, error.message)
  return true
}

export const registerCommsConversationTicketRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma } = deps
  // The same draft and create the paired MCP tools call.
  const tickets = createConversationTicketActions(deps, app.log)
  const actorFor = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    return actor && deps.requireUserActor(actor, reply) ? actor : null
  }
  const mutatorFor = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = actorFor(request, reply)
    return actor && requireMailMutationRequest(request, reply, deps) ? actor : null
  }

  // Writes nothing: the person reviews the draft and creates through the route below.
  app.post('/api/v1/comms/conversations/:id/ticket-draft', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    if (!actor) return reply
    const params = parseInput(IdParamsSchema, request.params, reply)
    const body = params && parseInput(CommsTicketDraftInputSchema, request.body, reply)
    if (!params || !body) return reply
    try {
      return createApiResponse(await tickets.draft(actor, params.id, body))
    } catch (error) {
      if (ticketError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/v1/comms/conversations/:id/tickets', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    if (!actor) return reply
    const params = parseInput(IdParamsSchema, request.params, reply)
    const body = params && parseInput(CreateCommsConversationTicketSchema, request.body, reply)
    if (!params || !body) return reply
    try {
      const task = await tickets.create(actor, params.id, body, taskEventOriginFor(request))
      if (!task) {
        sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
        return reply
      }
      return reply.code(201).send(createApiResponse(task))
    } catch (error) {
      if (ticketError(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/v1/comms/conversations/:id/tickets', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const params = parseInput(IdParamsSchema, request.params, reply)
    if (!params) return reply
    try {
      return createApiResponse(CommsConversationTicketsSchema.parse(
        await listConversationTickets(prisma, actor, params.id)))
    } catch (error) {
      if (ticketError(reply, error)) return reply
      throw error
    }
  })
}
