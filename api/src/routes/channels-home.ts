import type { FastifyInstance } from 'fastify'
import { canUseTeamSection, channelInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import { resolveOriginalActorEntitlements, UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from '@nessie/runtime'
import {
  AgentRecordSchema,
  ChannelsInboxUnreadResponseSchema,
  IntegratedProductResponseSchema,
  isAdminActor,
  LockedChannelDoorSchema,
  MeResponseSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { guestColleagues, listAgentsForUser, listProjectsForUser } from '@nessie/team-admin'

import { AttentionSummarySchema } from '../contracts/alerts.js'
import { FavoriteRecordSchema } from '../contracts/favorites.js'
import { ChannelRecordSchema, ProjectRecordSchema } from '../contracts/team.js'
import { PresenceListResponseSchema, UserRecordSchema, type UserRecord } from '../contracts/users-presence.js'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { hydrateAgentOwnerNames } from '../services/agent-owner-display.js'
import { admitAlertReader, AlertReaderMembershipUnavailableError } from '../services/alert-reader-authority.js'
import { getAttentionSummary } from '../services/alerts.js'
import { materializeAnnouncementAlerts } from '../services/announcement-audience.js'
import { buildMeResponse } from '../services/auth.js'
import { listChannelsForUser } from '../services/channels.js'
import { withDeepCrmReadiness } from '../services/deepcrm-readiness.js'
import { DEEP_WATER_PRODUCT_SLUG } from '../services/deepwater-activation.js'
import { resolveDeepWaterResearchReadiness } from '../services/deepwater-research-readiness.js'
import { listFavorites } from '../services/favorites.js'
import { listIntegratedProducts } from '../services/integrations.js'
import { listOrganizationPresence } from '../services/presence.js'
import { withProjectSharedTeams } from '../services/project-shared-teams.js'
import { listSelectedTeamPeople } from '../services/selected-team-people.js'
import { listChannelsInboxUnread } from '../services/unread-direct-messages.js'
import { billingAttentionScopeKey } from '../services/uoa-billing-alerts.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'
import { getUoaBillingOrganisationCapabilities } from '../services/uoa-billing-organisation.js'
import { listLocalUsersForTeam, toMemberDirectoryView, UoaIdentityMappingError } from '../services/users.js'
import { sendMemberManagementError } from './member-management-errors.js'
import type { RouteDeps } from './types.js'

const channelAgentSchema = AgentRecordSchema.pick({
  id: true, name: true, role: true, status: true, visibility: true, lastActivityAt: true, todosEnabled: true,
  createdAt: true, updatedAt: true, channelIds: true, teamId: true, dmAddressable: true, surfacePolicy: true,
  homeChannelId: true, agentKind: true, systemManaged: true, systemSlug: true, ownerUserId: true,
  avatarAttachmentId: true, avatarBackgroundColor: true,
})

const safeOptional = async <T>(work: () => Promise<T>, fallback: T): Promise<{ value: T; ok: boolean }> => {
  try {
    return { value: await work(), ok: true }
  } catch {
    return { value: fallback, ok: false }
  }
}

/**
 * Single-round-trip Channels home read for native iOS and Android apps.
 * Composes the exact per-resource readers under one authenticated selected-team
 * boundary, shares the organization/roster lookups, and participates in `nd1`
 * delta caching as a single snapshot instead of 13 separate HTTP round trips.
 */
export const registerChannelsHomeRoute = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, config, requireActorContext, requireUserActor, uoaIdentityDirectory } = deps

  const loadBillingAuthority = async (actor: AuthorizedActionContext) => {
    if (!actor.actionContext.uoaIdentity) return { billingManager: false }
    try {
      const source = await getUoaBillingOrganisationCapabilities(prisma, actor, {
        assuranceResolver: deps.uoaAssuranceResolver,
      })
      return {
        billingManager: source.capabilities.can_manage_billing,
        ...(source.financial_scope ? { billingScopeKey: billingAttentionScopeKey(source.financial_scope) } : {}),
      }
    } catch (error) {
      if (!(error instanceof UoaBillingError) && !(error instanceof UoaOrgRequestRejectedError)
        && !(error instanceof UoaOrgRequestUnavailableError)) throw error
      return { billingManager: false }
    }
  }

  app.get('/api/v1/messaging/channels/home', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply

    const authState = request.authenticatedState ?? await deps.authenticateRequest(request, reply)
    if (!authState) return reply
    if (authState.authority === 'organization' && !authState.selectedTeamAdmitted) {
      return sendApiError(reply, 401, 'REFRESH_REAUTH_REQUIRED', 'Renew your session to verify your current team access.')
    }

    const organizationId = actor.tenant.organizationId
    const teamId = selectedTeamIdOf(actor.tenant)
    const userId = actor.actor.actorId
    const isOrganizationAdmin = isAdminActor(actor)
    const identity = actor.actionContext.uoaIdentity

    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { externalOrgId: true },
    })

    if (organization?.externalOrgId && !identity) {
      return sendApiError(
        reply,
        403,
        'UOA_SESSION_REQUIRED',
        'UnlikeOtherAI could not verify your session. Sign in again and select this team.',
      )
    }

    const shapeUsers = (users: UserRecord[]): UserRecord[] =>
      isOrganizationAdmin ? users : toMemberDirectoryView(users, userId)

    // Share one selected-team people read between `users` and `favorites`.
    const rawPeoplePromise: Promise<UserRecord[]> = organization?.externalOrgId && identity
      ? listSelectedTeamPeople(prisma, { organizationId, teamId, identity }, uoaIdentityDirectory)
      : listLocalUsersForTeam(prisma, organizationId, teamId)

    const mePromise = buildMeResponse(
      prisma,
      authState.user,
      authState.claims,
      config,
      { assuranceResolver: deps.uoaAssuranceResolver, admittedActor: authState.actorContext },
    ).then((me) => MeResponseSchema.parse({ ...me, detectedCountry: null }))

    const channelsPromise = listChannelsForUser(
      prisma,
      userId,
      organizationId,
      { selectedTeamId: teamId },
      false,
      {
        personDisplays: deps.personDisplays,
        uoaAssuranceResolver: deps.uoaAssuranceResolver,
        isOrganizationAdmin,
        actorContext: actor,
      },
    ).then((rows) => ChannelRecordSchema.array().parse(rows))

    const projectViewer = { isOrganizationAdmin, organizationId, teamId, userId }
    const projectsPromise = listProjectsForUser(prisma, projectViewer)
      .then((rows) => withProjectSharedTeams(prisma, projectViewer, rows))
      .then((rows) => ProjectRecordSchema.array().parse(rows))

    const agentsPromise = Promise.all([
      canUseTeamSection(prisma, actor, 'admin'),
      listAgentsForUser(prisma, userId, organizationId, teamId, isOrganizationAdmin, true, actor),
    ]).then(async ([adminSection, rows]) => {
      if (!adminSection) return channelAgentSchema.array().parse(rows)
      return AgentRecordSchema.array().parse(await hydrateAgentOwnerNames(deps, actor, rows))
    })

    const favoritesPromise = safeOptional(async () => {
      const entitlements = identity ? await resolveOriginalActorEntitlements(prisma, actor) : undefined
      if (identity && (entitlements?.kind !== 'uoa' || !entitlements.teamIds.includes(teamId))) {
        return { rows: [] as ReturnType<typeof FavoriteRecordSchema.parse>[], forbidden: true }
      }
      const rows = await listFavorites(prisma, {
        organizationId,
        teamId,
        userId,
        includeAllOrgChannels: isOrganizationAdmin,
        uoaMembershipVerified: entitlements?.kind === 'uoa',
        eligiblePeople: async () => new Set((await rawPeoplePromise).map((person) => String(person.id))),
      })
      return { rows: FavoriteRecordSchema.array().parse(rows), forbidden: false }
    }, { rows: [], forbidden: false })

    const assistantPromise = safeOptional(() => deps.loadPersonalAssistantState(actor), null)

    const lockedPromise = safeOptional(async () => {
      const rooms = await prisma.channel.findMany({
        where: {
          organizationId,
          AND: [channelInTeamWhere(teamId, teamViewerOf(actor))],
          dashboardId: null,
          systemChannelType: null,
          type: 'standard',
          visibility: 'protected',
          deletedAt: null,
          archivedAt: null,
          project: { archivedAt: null },
          members: { none: { userId } },
        },
        select: { id: true, label: true, projectId: true, project: { select: { channelRoot: true } } },
        orderBy: [{ label: 'asc' }, { id: 'asc' }],
      })
      return LockedChannelDoorSchema.array().parse(rooms.map((room) => ({
        id: room.id,
        label: room.label,
        projectId: room.project?.channelRoot ? null : room.projectId,
      })))
    }, [])

    const attentionPromise = safeOptional(async () => {
      const reader = await admitAlertReader(prisma, actor, { organizationId, teamId, userId })
      await materializeAnnouncementAlerts(prisma, actor, reader.uoaTeamIds)
      const summary = await getAttentionSummary(prisma, {
        sourceActor: actor,
        reader: { ...reader, loadBillingAuthority: () => loadBillingAuthority(actor) },
        organizationId,
        teamId,
        userId,
      })
      return AttentionSummarySchema.parse(summary)
    }, null)

    const inboxUnreadPromise = safeOptional(async () => {
      const summary = await listChannelsInboxUnread(prisma, {
        organizationId,
        sourceActor: actor,
        teamId,
        uoaIdentity: identity,
        userId,
      }, deps.personDisplays)
      return ChannelsInboxUnreadResponseSchema.parse(summary)
    }, null)

    const presencePromise = safeOptional(async () => {
      const colleagues = await guestColleagues(prisma, { teamId, subject: identity?.subject })
      const users = await listOrganizationPresence(
        prisma,
        organizationId,
        colleagues && colleagues.map((person) => person.userId),
      )
      return PresenceListResponseSchema.parse({ users })
    }, { users: [] })

    const productsPromise = safeOptional(async () => {
      const products = await listIntegratedProducts(prisma, {
        organizationId,
        teamId: actor.tenant.teamId,
        userId,
      })
      const withResearch = actor.tenant.teamId && products.some((p) => p.slug === DEEP_WATER_PRODUCT_SLUG)
        ? await resolveDeepWaterResearchReadiness(prisma, actor, {
            teamId: actor.tenant.teamId,
            ledgerIdentity: deps.ledgerIdentity,
          }).then((research) =>
            products.map((p) => (p.slug === DEEP_WATER_PRODUCT_SLUG ? { ...p, research } : p)))
        : products
      const ready = await withDeepCrmReadiness(prisma, withResearch, actor, {
        teamId: actor.tenant.teamId,
        available: Boolean(deps.deepCrmMcpIdentity),
      })
      return IntegratedProductResponseSchema.array().parse(ready)
    }, [])

    let me
    let channels
    let projects
    let users
    let agents
    try {
      const [resolvedMe, resolvedChannels, resolvedProjects, resolvedRawPeople, resolvedAgents] = await Promise.all([
        mePromise,
        channelsPromise,
        projectsPromise,
        rawPeoplePromise,
        agentsPromise,
      ])
      me = resolvedMe
      channels = resolvedChannels
      projects = resolvedProjects
      users = UserRecordSchema.array().parse(shapeUsers(resolvedRawPeople))
      agents = resolvedAgents
    } catch (error) {
      if (error instanceof UoaIdentityMappingError) {
        request.log.error({ err: error, organizationId }, 'uoa identity mapping incomplete')
        return sendApiError(
          reply,
          409,
          'UOA_IDENTITY_MAPPING_REQUIRED',
          'This organisation has legacy people without a stable UnlikeOtherAI subject. '
            + 'Run the identity migration audit before using this directory.',
        )
      }
      if (error instanceof AlertReaderMembershipUnavailableError) {
        return sendApiError(reply, 503, 'MEMBERSHIP_UNAVAILABLE', 'Membership could not be verified')
      }
      if (sendMemberManagementError(request, reply, error, 'organization')) return reply
      throw error
    }

    const [favorites, assistant, locked, attention, inboxUnread, presence, products] = await Promise.all([
      favoritesPromise,
      assistantPromise,
      lockedPromise,
      attentionPromise,
      inboxUnreadPromise,
      presencePromise,
      productsPromise,
    ])

    const incomplete: string[] = []
    if (!favorites.ok) incomplete.push('favorites')
    if (!inboxUnread.ok) incomplete.push('inbox')

    return createApiResponse({
      me,
      channels,
      projects,
      users,
      agents,
      favorites: favorites.value.rows,
      assistant: assistant.value,
      locked: locked.value,
      attention: attention.value,
      inboxUnread: inboxUnread.value,
      presence: presence.value,
      products: products.value,
      incomplete,
    })
  })
}
