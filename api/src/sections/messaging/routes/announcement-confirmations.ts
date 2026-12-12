import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import {
  createApiResponse,
  parseRequest,
  sendAck,
  sendApiError,
  UuidSchema,
} from '../../../platform/http.js'
import {
  AnnouncementAccessUnavailableError,
  getOwnConfirmationReceipt,
  getConfirmationStatus,
  requestConfirmationReminders,
  updateConfirmationReceipt,
} from '../services/announcement-confirmations.js'
import { sendAnnouncementAudienceError } from './announcement-audience-errors.js'
import type { MessagingSectionDeps } from '../deps.js'

const MessageIdParamsSchema = z.object({ messageId: UuidSchema })

export const registerAnnouncementConfirmationRoutes = (
  app: FastifyInstance, deps: MessagingSectionDeps,
): void => {
  app.get('/messages/:messageId/confirmation', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest({ params: MessageIdParamsSchema }, request, reply)
    if (!parsed) return reply
    try {
      const receipt = await getOwnConfirmationReceipt(deps.prisma, actorContext, parsed.params.messageId)
      if (!receipt) return sendApiError(reply, 404, 'MESSAGE_NOT_FOUND', 'Message not found')
      return createApiResponse(receipt)
    } catch (error) {
      if (error instanceof AnnouncementAccessUnavailableError) {
        return sendApiError(reply, 503, 'MEMBERSHIP_UNAVAILABLE', 'Membership could not be verified')
      }
      throw error
    }
  })
  for (const action of ['seen', 'acknowledge'] as const) {
    app.post(`/messages/:messageId/${action}`, async (request, reply) => {
      const actorContext = deps.requireActorContext(request, reply)
      if (!actorContext) return reply
      const parsed = parseRequest({ params: MessageIdParamsSchema }, request, reply)
      if (!parsed) return reply
      try {
        const result = await updateConfirmationReceipt(deps.prisma, actorContext, parsed.params.messageId, action)
        if (result === 'not_found') return sendApiError(reply, 404, 'MESSAGE_NOT_FOUND', 'Message not found')
        if (result === 'forbidden') return sendApiError(reply, 403, 'CONFIRMATION_FORBIDDEN', 'You cannot confirm this announcement')
        return sendAck(reply)
      } catch (error) {
        if (error instanceof AnnouncementAccessUnavailableError) {
          return sendApiError(reply, 503, 'MEMBERSHIP_UNAVAILABLE', 'Membership could not be verified')
        }
        throw error
      }
    })
  }

  app.get('/messages/:messageId/confirmation-status', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest({ params: MessageIdParamsSchema }, request, reply)
    if (!parsed) return reply
    try {
      const status = await getConfirmationStatus(deps.prisma, actorContext, parsed.params.messageId)
      if (!status) return sendApiError(reply, 404, 'MESSAGE_NOT_FOUND', 'Message not found')
      if (status.forbidden) return sendApiError(reply, 403, 'CONFIRMATION_FORBIDDEN', 'Confirmation status is private')
      return createApiResponse(status)
    } catch (error) {
      if (sendAnnouncementAudienceError(reply, error)) return reply
      throw error
    }
  })

  app.post('/messages/:messageId/remind-unconfirmed', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest({ params: MessageIdParamsSchema }, request, reply)
    if (!parsed) return reply
    const count = await requestConfirmationReminders(deps.prisma, actorContext, parsed.params.messageId)
    if (count === 'not_found') return sendApiError(reply, 404, 'MESSAGE_NOT_FOUND', 'Message not found')
    if (count === 'forbidden') return sendApiError(reply, 403, 'REMINDER_FORBIDDEN', 'Only the current administrator who posted this announcement can send reminders')
    return createApiResponse({ queued: count })
  })
}
