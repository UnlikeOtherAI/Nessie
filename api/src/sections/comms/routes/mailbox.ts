import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { CreateMailboxMessageBodySchema, MailboxMessageRecordSchema } from '../contracts/mailbox.js'
import { createApiResponse, parseInput, sendApiError } from '../../../platform/http.js'
import {
  claimMailboxMessage,
  createMailboxMessage,
  listMailboxMessages,
  MAILBOX_ERROR_CODES,
  MailboxError,
  markMailboxMessageDelivered,
} from '../services/mailbox.js'
import type { CommsSectionDeps } from '../deps.js'

const MailboxListQuerySchema = z.object({
  planId: z.string().min(1).optional(),
  toAgentId: z.string().min(1).optional(),
})

const MailboxMessageParamsSchema = z.object({
  messageId: z.string().min(1),
})

export const registerMailboxRoutes = (app: FastifyInstance, deps: CommsSectionDeps): void => {
  const { prisma, requireActorContext, requireOwner } = deps

  app.get('/mailbox', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const query = parseInput(MailboxListQuerySchema, request.query, reply, 'query')
    if (!query) {
      return reply
    }
    const messages = await listMailboxMessages(prisma, actorContext.tenant.organizationId, query)
    return createApiResponse(MailboxMessageRecordSchema.array().parse(messages))
  })

  app.post('/mailbox', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const body = parseInput(CreateMailboxMessageBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    let message
    try {
      message = await createMailboxMessage(prisma, actorContext.tenant.organizationId, {
        ...body,
        actorId: actorContext.actor.actorId,
        actorType: actorContext.actor.actorType,
      })
    } catch (error) {
      if (error instanceof MailboxError && error.code === MAILBOX_ERROR_CODES.THREAD_NOT_FOUND) {
        sendApiError(reply, 404, error.code, error.message)
        return reply
      }
      if (
        error instanceof MailboxError
        && error.code === MAILBOX_ERROR_CODES.THREAD_CHANNEL_MISMATCH
      ) {
        sendApiError(reply, 400, error.code, error.message)
        return reply
      }
      if (
        error instanceof MailboxError
        && error.code === MAILBOX_ERROR_CODES.CORRELATION_CONFLICT
      ) {
        sendApiError(reply, 409, error.code, error.message)
        return reply
      }
      throw error
    }
    return reply.code(201).send(createApiResponse(MailboxMessageRecordSchema.parse(message)))
  })

  app.post('/mailbox/:messageId/deliver', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const params = parseInput(MailboxMessageParamsSchema, request.params, reply, 'params')
    if (!params) {
      return reply
    }
    const { messageId } = params
    const delivery = await markMailboxMessageDelivered(
      prisma,
      actorContext.tenant.organizationId,
      messageId,
    )
    if (delivery.kind === 'not_found') {
      sendApiError(reply, 404, 'MAILBOX_MESSAGE_NOT_FOUND', 'Mailbox message not found')
      return reply
    }
    if (delivery.kind === 'not_deliverable') {
      sendApiError(
        reply,
        409,
        'MAILBOX_MESSAGE_NOT_DELIVERABLE',
        'Mailbox message must be claimed before it can be marked delivered',
      )
      return reply
    }

    return createApiResponse(MailboxMessageRecordSchema.parse(delivery.message))
  })

  app.post('/mailbox/:messageId/claim', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const params = parseInput(MailboxMessageParamsSchema, request.params, reply, 'params')
    if (!params) {
      return reply
    }
    const { messageId } = params
    const claim = await claimMailboxMessage(
      prisma,
      actorContext.tenant.organizationId,
      messageId,
    )
    if (claim.kind === 'not_found') {
      sendApiError(reply, 404, 'MAILBOX_MESSAGE_NOT_FOUND', 'Mailbox message not found')
      return reply
    }
    if (claim.kind === 'not_claimable') {
      sendApiError(
        reply,
        409,
        'MAILBOX_MESSAGE_NOT_CLAIMABLE',
        'Mailbox message is not currently claimable',
      )
      return reply
    }

    return createApiResponse(MailboxMessageRecordSchema.parse(claim.message))
  })
}
