import { routeParams, scalarQuery } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'

import { CreateMailboxMessageBodySchema, MailboxMessageRecordSchema } from '../contracts/plans-mailbox.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  claimMailboxMessage,
  createMailboxMessage,
  listMailboxMessages,
  MAILBOX_ERROR_CODES,
  MailboxError,
  markMailboxMessageDelivered,
} from '../services/mailbox.js'
import { canReadMailboxMessage } from '../services/mailbox-read-access.js'
import type { RouteDeps } from './types.js'

export const registerMailboxRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireOrgAdmin } = deps

  app.get('/api/v1/comms/mailbox', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const query = scalarQuery.parse(request.query)
    const messages = await listMailboxMessages(
      prisma, actorContext.tenant.organizationId, { ...query, actor: actorContext },
    )
    return createApiResponse(MailboxMessageRecordSchema.array().parse(messages))
  })

  app.post('/api/v1/comms/mailbox', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const body = parseInput(CreateMailboxMessageBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    let message
    try {
      message = await createMailboxMessage(prisma, actorContext, body)
    } catch (error) {
      if (error instanceof MailboxError && error.code === MAILBOX_ERROR_CODES.HUMAN_REQUIRED) {
        sendApiError(reply, 403, error.code, error.message)
        return reply
      }
      if (error instanceof MailboxError && (
        error.code === MAILBOX_ERROR_CODES.THREAD_NOT_FOUND || error.code === MAILBOX_ERROR_CODES.REFERENCE_NOT_FOUND
      )) {
        sendApiError(reply, 404, error.code, error.message)
        return reply
      }
      if (
        error instanceof MailboxError
        && (error.code === MAILBOX_ERROR_CODES.THREAD_CHANNEL_MISMATCH
          || error.code === MAILBOX_ERROR_CODES.DESTINATION_REQUIRED)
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

  app.post('/api/v1/comms/mailbox/:messageId/deliver', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const { messageId } = routeParams(request.params, 'messageId')
    if (!(await canReadMailboxMessage(prisma, actorContext, messageId))) {
      return sendApiError(reply, 404, 'MAILBOX_MESSAGE_NOT_FOUND', 'Mailbox message not found')
    }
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

  app.post('/api/v1/comms/mailbox/:messageId/claim', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const { messageId } = routeParams(request.params, 'messageId')
    if (!(await canReadMailboxMessage(prisma, actorContext, messageId))) {
      return sendApiError(reply, 404, 'MAILBOX_MESSAGE_NOT_FOUND', 'Mailbox message not found')
    }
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
