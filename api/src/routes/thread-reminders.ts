import { routeParams, scalarQuery } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { ConversationReminderListSchema } from '@nessie/schemas'
import {
  cancelPendingConversationReminder,
  isUuid,
  listPendingConversationReminders,
} from '@nessie/team-admin'

import { createApiResponse, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import type { RouteDeps } from './types.js'

/** Current-conversation, person-controlled check-backs; ticket wakes have their own route. */
export const registerThreadReminderRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  app.get('/api/v1/messaging/threads/:threadId/reminders', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { threadId } = routeParams(request.params, 'threadId')
    const { cursor } = scalarQuery.parse(request.query)
    if (!isUuid(threadId)) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }
    if (cursor && !isUuid(cursor)) {
      sendApiError(reply, 400, 'INVALID_CURSOR', 'Invalid reminder cursor')
      return reply
    }
    const reminders = await listPendingConversationReminders(prisma, {
      ...(cursor ? { cursor } : {}),
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      threadId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    })
    if (!reminders) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }
    return createApiResponse(ConversationReminderListSchema.parse(reminders))
  })

  app.delete('/api/v1/messaging/threads/:threadId/reminders/:reminderId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { threadId, reminderId } = routeParams(request.params, 'threadId', 'reminderId')
    if (!isUuid(threadId)) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }
    if (!isUuid(reminderId)) {
      sendApiError(reply, 404, 'REMINDER_NOT_FOUND', 'This reminder already fired or was cancelled.')
      return reply
    }
    const outcome = await cancelPendingConversationReminder(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      threadId,
      reminderId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    })
    if (outcome !== 'cancelled') {
      sendApiError(reply, 404, outcome === 'thread_not_found' ? 'THREAD_NOT_FOUND' : 'REMINDER_NOT_FOUND',
        outcome === 'thread_not_found' ? 'Thread not found' : 'This reminder already fired or was cancelled.')
      return reply
    }
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'trigger.reminder_cancelled',
      resourceType: 'agent_reminder',
      resourceId: reminderId,
      outcome: 'success',
      metadata: { threadId },
    })
    return createApiResponse({ cancelled: true })
  })
}
