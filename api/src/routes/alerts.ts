import { parseOutput } from '../lib/api.js'
import { shellSingleRead, ShellReadRefusal, type ShellReadContext, type ShellRead } from './shell-operation.js'
import { requestUoaReadOf } from '../services/request-uoa-read.js'
import { createLiveOrganizationCache, liveCacheKey } from '@nessie/runtime'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from '@nessie/runtime'

import { parseChannelId, parseUserId, type AuthorizedActionContext } from '@nessie/schemas'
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
) => {
  invitationDisplay = { assuranceResolver: deps.uoaAssuranceResolver, ...invitationDisplay }
  const { prisma, realtimeHub, requireActorContext, buildChannelRealtimeScopes } = deps

  const billingCapabilities = createLiveOrganizationCache<
    Awaited<ReturnType<typeof getUoaBillingOrganisationCapabilities>>>({
    copy: structuredClone, maxEntries: 256, maxInFlight: 32, maxWeight: 256,
    ttlMs: 30_000, weigh: () => 1,
    overloaded: () => new UoaBillingError('UOA_BILLING_ACTION_UNAVAILABLE', 'Billing capability reads are busy.', 503),
  })
  const currentBillingAuthority = async (actor: AuthorizedActionContext) => {
    if (!actor.actionContext.uoaIdentity) return { billingManager: false }
    try {
      const load = () => getUoaBillingOrganisationCapabilities(prisma, actor,
        { assuranceResolver: deps.uoaAssuranceResolver })
      const identity = actor.actionContext.uoaIdentity
      const source = requestUoaReadOf(actor) ? await billingCapabilities.read(
        liveCacheKey(identity.organizationId, identity, actor.tenant.teamId ?? 'organisation'),
        identity.organizationId, load) : await load()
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
    actorContext: AuthorizedActionContext,
  ): Promise<AlertReader> => {
    let reader: AlertReader
    try {
      reader = await admitAlertReader(prisma, actorContext, {
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        userId: actorContext.actor.actorId,
      })
    } catch (error) {
      if (error instanceof AlertReaderMembershipUnavailableError) {
        throw new ShellReadRefusal({ status: 503, code: 'MEMBERSHIP_UNAVAILABLE', message: 'Membership could not be verified' })
      }
      throw error
    }
    await materializeAnnouncementAlerts(prisma, actorContext, reader.uoaTeamIds)
    if (reader.currentAuthority) Object.assign(reader.currentAuthority, await currentBillingAuthority(actorContext))
    return reader
  }

  app.get('/api/alerts', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    reply.header('Cache-Control', 'private, no-store')

    const query = parseInput(ListAlertsQuerySchema, request.query, reply)
    if (!query) return reply

    const reader = await admitBellReader(actorContext)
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

  const readSummary: ShellRead = read => readAttentionSummary(deps, read, admitBellReader)
  app.get('/api/alerts/summary', shellSingleRead(deps, readSummary))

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
      billingAuthority: await currentBillingAuthority(actorContext),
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
  return { readSummary }
}

export const readAttentionSummary = async (deps: RouteDeps, { actor: actorContext }: ShellReadContext,
  admitBellReader: (actor: AuthorizedActionContext) => Promise<AlertReader>) => {
  const { prisma } = deps
    const reader = await admitBellReader(actorContext)
    const summary = await getAttentionSummary(prisma, {
      sourceActor: actorContext,
      reader,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    })
    return parseOutput(AttentionSummarySchema, summary)
  }
