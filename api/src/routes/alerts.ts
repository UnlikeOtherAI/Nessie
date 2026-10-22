import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import { parseChannelId, parseUserId } from '@nessie/schemas'
import {
  ListAlertsResponseSchema,
  AttentionSummarySchema,
  MarkAlertsReadBodySchema,
  MarkAlertsReadResponseSchema,
} from '../contracts/alerts.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { projectDeepCrmAlertDisplay } from '../services/deepcrm-alert-display.js'
import { getAttentionSummary, listUserAlerts, markUserAlertsRead } from '../services/alerts.js'
import { AnnouncementMembershipUnavailableError,
  currentAnnouncementTeamIds, materializeAnnouncementAlerts } from '../services/announcement-audience.js'
import { organizationPersonNames } from '../services/organization-person-names.js'
import { projectInvitationAlertDisplay, type InvitationAlertDisplayDeps } from '../services/invitation-alert-display.js'
import type { RouteDeps } from './types.js'

// User alerts (#246): the durable alerts surface. Every read is pinned to the
// caller's organization AND user id; `alert.read` realtime events fan out per
// channel so the recipient's other devices sync read state.
export const registerAlertRoutes = (
  app: FastifyInstance, deps: RouteDeps, invitationDisplay: InvitationAlertDisplayDeps = {},
): void => {
  invitationDisplay = { assuranceResolver: deps.uoaAssuranceResolver, ...invitationDisplay }
  const { prisma, realtimeHub, requireActorContext, buildChannelRealtimeScopes } = deps

  app.get('/api/alerts', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    reply.header('Cache-Control', 'private, no-store')

    const query = request.query as Record<string, string | undefined>
    let limit: number | undefined
    if (query.limit !== undefined) {
      const parsed = Number.parseInt(query.limit, 10)
      if (!Number.isFinite(parsed) || parsed < 1) {
        sendApiError(reply, 400, 'VALIDATION_ERROR', 'limit must be a positive integer', 'limit')
        return reply
      }
      limit = parsed
    }

    let currentTeamIds: string[]
    try {
      await materializeAnnouncementAlerts(prisma, actorContext)
      currentTeamIds = await currentAnnouncementTeamIds(prisma, actorContext)
    } catch (error) {
      if (error instanceof AnnouncementMembershipUnavailableError) {
        return sendApiError(reply, 503, 'MEMBERSHIP_UNAVAILABLE', 'Membership could not be verified')
      }
      throw error
    }
    const result = await listUserAlerts(prisma, {
      sourceActor: actorContext,
      personNames: organizationPersonNames(prisma, {
        organizationId: actorContext.tenant.organizationId, teamId: selectedTeamIdOf(actorContext.tenant),
        uoaIdentity: actorContext.actionContext.uoaIdentity,
      }, deps.personDisplays),
      currentTeamIds,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
      cursor: query.cursor,
      direction: query.direction === 'backward' ? 'backward' : 'forward',
      limit,
      unreadOnly: query.unread === 'true' || query.unread === '1',
    })

    const alerts = await projectInvitationAlertDisplay(prisma, actorContext, result.data, invitationDisplay)
    const displayed = await projectDeepCrmAlertDisplay(prisma, actorContext, alerts, invitationDisplay)
    return createApiResponse(ListAlertsResponseSchema.parse(displayed), result.meta)
  })

  app.get('/api/alerts/summary', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    let currentTeamIds: string[]
    try {
      await materializeAnnouncementAlerts(prisma, actorContext)
      currentTeamIds = await currentAnnouncementTeamIds(prisma, actorContext)
    } catch (error) {
      if (error instanceof AnnouncementMembershipUnavailableError) {
        return sendApiError(reply, 503, 'MEMBERSHIP_UNAVAILABLE', 'Membership could not be verified')
      }
      throw error
    }
    const summary = await getAttentionSummary(prisma, {
      sourceActor: actorContext,
      currentTeamIds,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    })
    return createApiResponse(AttentionSummarySchema.parse(summary))
  })

  app.post('/api/alerts/read', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(MarkAlertsReadBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId
    let currentTeamIds: string[]
    try {
      currentTeamIds = await currentAnnouncementTeamIds(prisma, actorContext)
    } catch (error) {
      if (error instanceof AnnouncementMembershipUnavailableError) {
        return sendApiError(reply, 503, 'MEMBERSHIP_UNAVAILABLE', 'Membership could not be verified')
      }
      throw error
    }
    const result = await markUserAlertsRead(prisma, {
      sourceActor: actorContext,
      currentTeamIds,
      organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId,
      ids: body.ids,
      all: body.all,
      surface: body.surface
        ? {
            kind: body.surface.kind,
            projectId: body.surface.projectId,
          }
        : undefined,
    })

    // Cross-device read-state sync: one alert.read event per affected channel,
    // best-effort — the read itself is already durable.
    const alertIdsByChannel = new Map<string, string[]>()
    for (const alert of result.readAlerts) {
      if (!alert.channelId) continue
      const ids = alertIdsByChannel.get(alert.channelId) ?? []
      ids.push(alert.id)
      alertIdsByChannel.set(alert.channelId, ids)
    }
    for (const [channelId, alertIds] of alertIdsByChannel) {
      try {
        await realtimeHub.publishWs(
          buildChannelRealtimeScopes({ channelId, organizationId }),
          {
            data: {
              userId: parseUserId(userId),
              alertIds,
              channelId: parseChannelId(channelId),
              readAt: result.readAt.toISOString(),
            },
            event: 'alert.read',
          },
        )
      } catch (error) {
        app.log.error({ err: error, channelId }, '[alerts] failed to publish alert.read')
      }
    }

    return createApiResponse(
      MarkAlertsReadResponseSchema.parse({
        read: result.read,
        unreadCount: result.unreadCount,
      }),
    )
  })
}
