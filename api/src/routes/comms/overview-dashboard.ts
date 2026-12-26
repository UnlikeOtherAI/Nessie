import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import {
  CommsContactSuggestionListResponseSchema,
  CommsCustomerAuthoritiesSchema,
  CommsOverviewLifecycleSchema,
  CommsOverviewQueueSchema,
  CommsOverviewTeamSchema,
  CommsOverviewTrendSchema,
  DEEPCRM_CATALOG_ID,
} from '@nessie/schemas'
import { guestColleagues } from '@nessie/team-admin'
import { z } from 'zod'

import { PresenceListResponseSchema } from '../../contracts/users-presence.js'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { visibleCommsTeamIds } from '../../services/comms/access.js'
import { listChannelDirectory } from '../../services/comms/channels.js'
import { createContactServiceDeps } from '../../services/comms/contacts/deps.js'
import { loadContactLabels } from '../../services/comms/contacts/read.js'
import { listContactSuggestions } from '../../services/comms/contacts/suggestion-actions.js'
import { resolveCommsConversationScope } from '../../services/comms/conversation-query.js'
import { listVisibleCustomerAuthorities } from '../../services/comms/customer-authority-access.js'
import { loadCommsOverviewQueue, loadCommsOverviewTeam } from '../../services/comms/overview.js'
import type { CommsLifecycleReader } from '../../services/comms/overview-lifecycle.js'
import { isValidTimeZone, loadCommsOverviewTrend } from '../../services/comms/overview-trend.js'
import { automaticallyConnectDeepCrm } from '../../services/deepcrm-auto-connect.js'
import { canConfigureTeamCrm } from '../../services/deepcrm-readiness.js'
import { listOrganizationPresence } from '../../services/presence.js'
import { readRequestTeamName } from '../../services/request-team-name.js'
import type { RouteDeps } from '../types.js'
import { deepCrmConnectionFor } from './customer-read.js'

const CommsOverviewDashboardQuerySchema = z.object({
  teamId: z.string().uuid().optional(),
  tab: z.enum(['open', 'assigned', 'unassigned']).default('open'),
  inboxPage: z.coerce.number().int().min(1).default(1),
  suggestionPage: z.coerce.number().int().min(1).default(1),
  days: z.coerce.number().int().refine((v) => v === 7 || v === 14 || v === 30, 'Days must be 7, 14, or 30').default(14),
  tz: z.string().min(1).max(100).default('UTC'),
}).strict()

type SectionResult<T> = { ok: true; data: T } | { ok: false }

const settleSection = async <T>(work: () => Promise<T>): Promise<SectionResult<T>> => {
  try {
    return { ok: true, data: await work() }
  } catch {
    return { ok: false }
  }
}

/**
 * Single-round-trip Clients Dashboard read for native iOS and Android apps.
 * Eliminates the 3–4 level sequential waterfall (`endpoints` -> `crm-authorities`
 * -> 5 overview reads -> `identity/presence`) by resolving scope once and running
 * every dashboard section in parallel under one `nd1` delta snapshot.
 *
 * Each card settles independently (`{ ok: true, data }` | `{ ok: false }`) so
 * a slow or failed CRM/provider read never blocks or breaks the other cards.
 */
export const registerCommsOverviewDashboardRoute = (
  app: FastifyInstance,
  deps: RouteDeps,
  lifecycle: CommsLifecycleReader,
): void => {
  const { prisma } = deps
  const contacts = createContactServiceDeps({
    sourceAuthority: { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver },
    personDisplays: deps.personDisplays,
    prisma,
    encryptionKeyRing: deps.encryptionKeyRing,
    deepCrm: deepCrmConnectionFor(deps),
    embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
  })

  app.get('/api/v1/comms/overview/dashboard', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply

    const query = parseInput(CommsOverviewDashboardQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    if (!isValidTimeZone(query.tz)) {
      return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Unknown time zone')
    }

    const scope = await resolveCommsConversationScope(prisma, actor, query.teamId)
    if (!scope) return sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')

    const organizationId = actor.tenant.organizationId
    const selectedTeamId = selectedTeamIdOf(actor.tenant)
    const identity = actor.actionContext.uoaIdentity

    const readAuthorities = async () => {
      try {
        await automaticallyConnectDeepCrm(deps, actor, request.id, {}, { profile: true })
      } catch {
        // Keep saved mappings readable if automatic provisioning needs attention.
      }
      const [authorities, visibleTeamIds] = await Promise.all([
        listVisibleCustomerAuthorities(prisma, actor),
        visibleCommsTeamIds(prisma, actor),
      ])
      const teams = await prisma.team.findMany({
        where: { id: { in: visibleTeamIds }, project: { organizationId } },
        select: { id: true, name: true, externalOrgId: true, externalTeamId: true },
        orderBy: { name: 'asc' },
      })
      const namedTeams = await Promise.all(teams.map(async (team) => ({
        ...team,
        name: await readRequestTeamName(prisma, actor, team.id, {
          assuranceResolver: deps.uoaAssuranceResolver,
          ...deps.deepCrmRosterTransport,
        }),
      })))
      return CommsCustomerAuthoritiesSchema.parse({
        catalogEntryId: DEEPCRM_CATALOG_ID,
        deepCrmAvailable: Boolean(deps.deepCrmMcpIdentity),
        teams: namedTeams.map((team) => ({
          id: team.id,
          name: team.name,
          externalOrgId: team.externalOrgId,
          externalTeamId: team.externalTeamId,
          canConfigure: canConfigureTeamCrm(actor, team.externalTeamId),
        })),
        authorities: authorities.map((authority) => ({
          teamId: authority.teamId,
          externalOrgId: authority.externalOrgId,
          externalTeamId: authority.externalTeamId,
          provider: authority.provider,
          providerAccountId: authority.providerAccountId,
          objectType: authority.objectType,
          displayNameAttribute: authority.displayNameAttribute,
          emailAttribute: authority.emailAttribute,
          phoneAttribute: authority.phoneAttribute,
        })),
      })
    }

    const readPresence = async () => {
      const colleagues = await guestColleagues(prisma, { teamId: selectedTeamId, subject: identity?.subject })
      const users = await listOrganizationPresence(
        prisma,
        organizationId,
        colleagues && colleagues.map((person) => person.userId),
      )
      return PresenceListResponseSchema.parse({ users })
    }

    const [
      directory,
      authorities,
      lifecycleSection,
      suggestionsSection,
      queueSection,
      teamSection,
      presenceSection,
      trendSection,
    ] = await Promise.all([
      listChannelDirectory(prisma, actor),
      settleSection(readAuthorities),
      settleSection(async () => CommsOverviewLifecycleSchema.parse(await lifecycle(actor, request.id, query.teamId))),
      settleSection(async () => CommsContactSuggestionListResponseSchema.parse(
        await listContactSuggestions(contacts, actor, scope, {
          teamId: query.teamId,
          status: 'open',
          limit: 5,
          page: query.suggestionPage,
        }),
      )),
      settleSection(async () => CommsOverviewQueueSchema.parse(
        await loadCommsOverviewQueue(
          prisma,
          scope,
          { tab: query.tab, page: query.inboxPage, teamId: query.teamId },
          (contactIds) => loadContactLabels(contacts, actor, contactIds),
          { actor, personDisplays: deps.personDisplays },
        ),
      )),
      settleSection(async () => CommsOverviewTeamSchema.parse(
        await loadCommsOverviewTeam(prisma, actor, scope, query.teamId, deps.uoaIdentityDirectory),
      )),
      settleSection(readPresence),
      settleSection(async () => CommsOverviewTrendSchema.parse(
        await loadCommsOverviewTrend(prisma, scope, { days: query.days, timeZone: query.tz, teamId: query.teamId }),
      )),
    ])

    return createApiResponse({
      directory,
      authorities,
      lifecycle: lifecycleSection,
      suggestions: suggestionsSection,
      queue: queueSection,
      team: teamSection,
      presence: presenceSection,
      trend: trendSection,
    })
  })
}
