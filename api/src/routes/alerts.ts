import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import { parseChannelId, parseUserId } from '@nessie/schemas'
import {
  ListAlertsResponseSchema,
  AttentionSummarySchema,
  MarkAlertsReadBodySchema,
  MarkAlertsReadResponseSchema,
} from '../contracts/alerts.js'
import { createApiResponse, parseApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { getAttentionSummary, listUserAlerts, markUserAlertsRead } from '../services/alerts.js'
import { AnnouncementMembershipUnavailableError,
  AnnouncementMembershipDeniedError, currentAnnouncementAudience, materializeAnnouncementAlerts,
  type AnnouncementAudienceDeps } from '../services/announcement-audience.js'
import { teamPersonNames } from '../services/team-person-names.js'
import { projectInvitationAlertDisplay, type InvitationAlertDisplayDeps } from '../services/invitation-alert-display.js'
import type { RouteDeps } from './types.js'

// User alerts (#246): the durable alerts surface. Every read is pinned to the
// caller's organization AND user id; `alert.read` realtime events fan out per
// channel so the recipient's other devices sync read state.
export const registerAlertRoutes = (
  app: FastifyInstance, deps: RouteDeps, invitationDisplay: InvitationAlertDisplayDeps = {},
  audienceDeps: AnnouncementAudienceDeps = {},
): void => {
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

    let audience: Awaited<ReturnType<typeof currentAnnouncementAudience>>
    try {
      await materializeAnnouncementAlerts(prisma, actorContext, audienceDeps)
      audience = await currentAnnouncementAudience(prisma, actorContext, audienceDeps)
    } catch (error) {
      if (error instanceof AnnouncementMembershipUnavailableError) {
        return sendApiError(reply, 503, 'MEMBERSHIP_UNAVAILABLE', 'Membership could not be verified')
      }
      if (error instanceof AnnouncementMembershipDeniedError) {
        return sendApiError(reply, 403, 'SCOPE_ENTITLEMENT_DENIED', 'This team access is unavailable.')
      }
      throw error
    }
    const result = await listUserAlerts(prisma, {
      personNames: teamPersonNames(prisma, {
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        userId: actorContext.actor.actorId,
        uoaIdentity: actorContext.actionContext.uoaIdentity,
      }),
      currentTeamIds: audience.teamIds,
      currentAuthority: audience.currentAuthority,
      teamProductScopes: audience.teamProductScopes,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
      cursor: query.cursor,
      direction: query.direction === 'backward' ? 'backward' : 'forward',
      limit,
      unreadOnly: query.unread === 'true' || query.unread === '1',
    })

    const alerts = await projectInvitationAlertDisplay(prisma, actorContext, result.data, invitationDisplay)
    return createApiResponse(parseApiResponse(ListAlertsResponseSchema, alerts), result.meta)
  })

  app.get('/api/alerts/summary', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    let audience: Awaited<ReturnType<typeof currentAnnouncementAudience>>
    try {
      await materializeAnnouncementAlerts(prisma, actorContext, audienceDeps)
      audience = await currentAnnouncementAudience(prisma, actorContext, audienceDeps)
    } catch (error) {
      if (error instanceof AnnouncementMembershipUnavailableError) {
        return sendApiError(reply, 503, 'MEMBERSHIP_UNAVAILABLE', 'Membership could not be verified')
      }
      if (error instanceof AnnouncementMembershipDeniedError) {
        return sendApiError(reply, 403, 'SCOPE_ENTITLEMENT_DENIED', 'This team access is unavailable.')
      }
      throw error
    }
    const summary = await getAttentionSummary(prisma, {
      currentTeamIds: audience.teamIds,
      currentAuthority: audience.currentAuthority,
      teamProductScopes: audience.teamProductScopes,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    })
    return createApiResponse(parseApiResponse(AttentionSummarySchema, summary))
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
    let audience: Awaited<ReturnType<typeof currentAnnouncementAudience>>
    try {
      audience = await currentAnnouncementAudience(prisma, actorContext, audienceDeps)
    } catch (error) {
      if (error instanceof AnnouncementMembershipUnavailableError) {
        return sendApiError(reply, 503, 'MEMBERSHIP_UNAVAILABLE', 'Membership could not be verified')
      }
      if (error instanceof AnnouncementMembershipDeniedError) {
        return sendApiError(reply, 403, 'SCOPE_ENTITLEMENT_DENIED', 'This team access is unavailable.')
      }
      throw error
    }
    const result = await markUserAlertsRead(prisma, {
      currentTeamIds: audience.teamIds,
      currentAuthority: audience.currentAuthority,
      teamProductScopes: audience.teamProductScopes,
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
      parseApiResponse(MarkAlertsReadResponseSchema, {
        read: result.read,
        unreadCount: result.unreadCount,
      }),
    )
  })
}
