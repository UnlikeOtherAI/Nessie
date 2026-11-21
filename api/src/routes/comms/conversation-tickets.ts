import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  CommsConversationTicketsSchema,
  CommsTicketDraftInputSchema,
  CommsTicketDraftSchema,
  CreateCommsConversationTicketSchema,
  TaskRecordSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { getTask } from '../../services/tasks.js'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { taskEventOriginFor } from '../../lib/task-event-origin.js'
import { CommsTicketError } from '../../services/comms/conversation-ticket-context.js'
import { draftConversationTicket } from '../../services/comms/conversation-ticket-draft.js'
import { createConversationTicket, listConversationTickets } from '../../services/comms/conversation-tickets.js'
import { createContactServiceDeps } from '../../services/comms/contacts/deps.js'
import { deepCrmConnectionFor } from './customer-read.js'
import { requireMailMutationRequest } from '../connected-mail.js'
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
  const contacts = createContactServiceDeps({
    sourceAuthority: { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver },
    personDisplays: deps.personDisplays,
    prisma,
    encryptionKeyRing: deps.encryptionKeyRing,
    deepCrm: deepCrmConnectionFor(deps),
    embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
  })
  const actorFor = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    return actor && deps.requireUserActor(actor, reply) ? actor : null
  }
  const mutatorFor = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = actorFor(request, reply)
    return actor && requireMailMutationRequest(request, reply, deps) ? actor : null
  }
  const canReadTask = (actor: AuthorizedActionContext) => async (taskId: string): Promise<boolean> =>
    Boolean(await getTask(prisma, taskId, actor.tenant.organizationId, await deps.taskVisibilityFor(actor),
      actor.actor.actorId, actor.actionContext.uoaIdentity, deps.personDisplays))
  const embeddingFor = (actor: AuthorizedActionContext) => {
    const model = deps.sharedModelClient?.embeddingModel
    const uoaIdentity = actor.actionContext.uoaIdentity
    if (!model) return undefined
    return { model, ...(uoaIdentity ? { origin: { userId: actor.actor.actorId, uoaIdentity } } : {}) }
  }

  // Writes nothing: the person reviews the draft and creates through the route below.
  app.post('/api/comms/conversations/:id/ticket-draft', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    if (!actor) return reply
    const params = parseInput(IdParamsSchema, request.params, reply)
    const body = params && parseInput(CommsTicketDraftInputSchema, request.body, reply)
    if (!params || !body) return reply
    try {
      const draft = await draftConversationTicket({
        prisma, contacts, config: deps.config.model, ledgerIdentity: deps.ledgerIdentity, logger: app.log,
      }, actor, params.id, { ...body, accessibleProjectIds: await deps.listAccessibleProjectIds(actor) })
      return createApiResponse(CommsTicketDraftSchema.parse(draft))
    } catch (error) {
      if (ticketError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/comms/conversations/:id/tickets', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    if (!actor) return reply
    const params = parseInput(IdParamsSchema, request.params, reply)
    const body = params && parseInput(CreateCommsConversationTicketSchema, request.body, reply)
    if (!params || !body) return reply
    try {
      const files = { prisma, fileService: deps.fileService }
      const { taskId } = await createConversationTicket(files, actor, params.id, body, {
        rosterDeps: { assuranceResolver: deps.uoaAssuranceResolver },
        accessibleProjectIds: await deps.listAccessibleProjectIds(actor),
        parentReadable: canReadTask(actor),
        embedding: embeddingFor(actor),
        origin: taskEventOriginFor(request),
      })
      const task = await getTask(prisma, taskId, actor.tenant.organizationId, await deps.taskVisibilityFor(actor),
        actor.actor.actorId, actor.actionContext.uoaIdentity, deps.personDisplays)
      if (!task) {
        sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
        return reply
      }
      return reply.code(201).send(createApiResponse(TaskRecordSchema.parse(task)))
    } catch (error) {
      if (ticketError(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/comms/conversations/:id/tickets', async (request, reply) => {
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
