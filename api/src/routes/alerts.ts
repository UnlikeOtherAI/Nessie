import type { FastifyInstance, FastifyReply } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from '@nessie/runtime'

import { parseChannelId, parseOrganizationId, parseTeamId, parseUserId, type AuthorizedActionContext } from '@nessie/schemas'
import {
  ListAlertsResponseSchema,
  ListAlertsQuerySchema,
  AttentionSummarySchema,
  MarkAlertsReadBodySchema,
  MarkAlertsReadResponseSchema,
} from '../contracts/alerts.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { projectDeepCrmAlertDisplay } from '../services/deepcrm-alert-display.js'
import { getAttentionSummary, listUserAlerts, markUserAlertsRead } from '../services/alerts.js'
import { admitAlertReader, AlertReaderMembershipUnavailableError,
  type AlertReader } from '../services/alert-reader-authority.js'
import { AnnouncementMembershipUnavailableError,
  currentAnnouncementTeamIds, materializeAnnouncementAlerts } from '../services/announcement-audience.js'
import { organizationPersonNames } from '../services/organization-person-names.js'
import { projectInvitationAlertDisplay, type InvitationAlertDisplayDeps } from '../services/invitation-alert-display.js'
import type { RouteDeps } from './types.js'
import { getUoaBillingOrganisationCapabilities } from '../services/uoa-billing-organisation.js'
import { billingAttentionScopeKey } from '../services/uoa-billing-alerts.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'

// User alerts (#246): the durable alerts surface. Every read is pinned to the
// caller's organization AND user id; `alert.read` realtime events fan out per
// channel so the recipient's other devices sync read state.
export const registerAlertRoutes = (
  app: FastifyInstance, deps: RouteDeps, invitationDisplay: InvitationAlertDisplayDeps = {},
): void => {
  invitationDisplay = { assuranceResolver: deps.uoaAssuranceResolver, ...invitationDisplay }
  const { prisma, realtimeHub, requireActorContext, buildChannelRealtimeScopes } = deps

  const currentBillingAuthority = async (actor: AuthorizedActionContext) => {
    if (!actor.actionContext.uoaIdentity) return { billingManager: false }
    try {
      const source = await getUoaBillingOrganisationCapabilities(prisma, actor,
        { assuranceResolver: deps.uoaAssuranceResolver })
      return { billingManager: source.capabilities.can_manage_billing,
        ...(source.financial_scope ? { billingScopeKey: billingAttentionScopeKey(source.financial_scope) } : {}) }
    } catch (error) {
      if (!(error instanceof UoaBillingError) && !(error instanceof UoaOrgRequestRejectedError)
        && !(error instanceof UoaOrgRequestUnavailableError)) throw error
      // A billing outage hides these notices, without taking down the bell.
      app.log.warn({ billingErrorCode: error instanceof UoaBillingError ? error.code : 'UOA_ASSURANCE_UNAVAILABLE' },
        'Billing notification authority unavailable')
      return { billingManager: false }
    }
  }

  // The bell's reads admit the reader once (one consumed receipt answers the
  // visibility authority and the announcement teams), then backfill any
  // announcement row the reader is still missing — usually none, with no write.
  const admitBellReader = async (
    actorContext: AuthorizedActionContext, reply: FastifyReply,
  ): Promise<AlertReader | null> => {
    let reader: AlertReader
    try {
      reader = await admitAlertReader(prisma, actorContext, {
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        userId: actorContext.actor.actorId,
      })
    } catch (error) {
      if (error instanceof AlertReaderMembershipUnavailableError) {
        sendApiError(reply, 503, 'MEMBERSHIP_UNAVAILABLE', 'Membership could not be verified')
        return null
      }
      throw error
    }
    await materializeAnnouncementAlerts(prisma, actorContext, reader.uoaTeamIds)
    return { ...reader, loadBillingAuthority: () => currentBillingAuthority(actorContext) }
  }

  app.get('/api/v1/messaging/alerts', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    reply.header('Cache-Control', 'private, no-store')

    const query = parseInput(ListAlertsQuerySchema, request.query, reply)
    if (!query) return reply

    const reader = await admitBellReader(actorContext, reply)
    if (!reader) return reply
    const result = await listUserAlerts(prisma, {
      sourceActor: actorContext,
      personNames: organizationPersonNames(prisma, {
        organizationId: actorContext.tenant.organizationId, teamId: selectedTeamIdOf(actorContext.tenant),
        uoaIdentity: actorContext.actionContext.uoaIdentity,
      }, deps.personDisplays),
      reader,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
      cursor: query.cursor,
      direction: query.direction,
      limit: query.limit,
      unreadOnly: query.unread,
      includeTotal: query.includeTotal,
    })

    const alerts = await projectInvitationAlertDisplay(prisma, actorContext, result.data, invitationDisplay)
    const displayed = await projectDeepCrmAlertDisplay(prisma, actorContext, alerts, invitationDisplay)
    return createApiResponse(ListAlertsResponseSchema.parse(displayed), result.meta)
  })

  app.get('/api/v1/messaging/alerts/summary', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const reader = await admitBellReader(actorContext, reply)
    if (!reader) return reply
    const summary = await getAttentionSummary(prisma, {
      sourceActor: actorContext,
      reader,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    })
    return createApiResponse(AttentionSummarySchema.parse(summary))
  })

  app.post('/api/v1/messaging/alerts/read', async (request, reply) => {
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
    let billingAuthority: Awaited<ReturnType<typeof currentBillingAuthority>>
    try {
      ;[currentTeamIds, billingAuthority] = await Promise.all([
        currentAnnouncementTeamIds(prisma, actorContext),
        currentBillingAuthority(actorContext),
      ])
    } catch (error) {
      if (error instanceof AnnouncementMembershipUnavailableError) {
        return sendApiError(reply, 503, 'MEMBERSHIP_UNAVAILABLE', 'Membership could not be verified')
      }
      throw error
    }
    const result = await markUserAlertsRead(prisma, {
      sourceActor: actorContext,
      currentTeamIds,
      billingAuthority,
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

    // Recipient-private read sync covers channel-less alerts that have no channel room fan-out.
    const channelLessAlertIds = result.readAlerts.filter((a) => !a.channelId).map((a) => a.id)
    if (channelLessAlertIds.length > 0) {
      const alertTeamId = selectedTeamIdOf(actorContext.tenant)
      void realtimeHub.publishWs([{
        kind: 'user',
        organizationId: parseOrganizationId(organizationId),
        userId: parseUserId(userId),
        ...(alertTeamId ? { teamId: parseTeamId(alertTeamId) } : {}),
      }], {
        data: {
          userId: parseUserId(userId),
          alertIds: channelLessAlertIds,
          readAt: result.readAt.toISOString(),
        },
        event: 'alert.read',
      }).catch(() => {})
    }

    // Cross-device read-state sync: one alert.read event per affected channel,
    // best-effort — the read itself is already durable.
    const alertIdsByChannel = new Map<string, string[]>()
    for (const alert of result.readAlerts) {
      if (!alert.channelId) continue
      const ids = alertIdsByChannel.get(alert.channelId) ?? []
      ids.push(alert.id)
      alertIdsByChannel.set(alert.channelId, ids)
    }
    await Promise.allSettled(
      [...alertIdsByChannel].map(async ([channelId, alertIds]) => {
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
      }),
    )

    return createApiResponse(
      MarkAlertsReadResponseSchema.parse({
        read: result.read,
        unreadCount: result.unreadCount,
      }),
    )
  })
}
