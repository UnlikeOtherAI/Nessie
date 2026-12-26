import { Prisma, type PrismaClient } from '@prisma/client'
import { buildAgentVisibilityWhere, buildVisibleAgentWhere, conversableSiteAgentFilter } from '@nessie/db'
import type { EntitySearchGenerator, GeneratorQuery, SearchHit, SearchViewer } from '@nessie/retrieval'
import {
  AgentAvatarBackgroundColorSchema, buildEntityPath, buildPage, decodeKeysetCursor, NESSIE_SUPPORT_AGENT_SLUG,
  resolvePageLimit, type PaginationParams, type AgentRecord, type AuthorizedActionContext,
} from '@nessie/schemas'
import { AgentAccessUnavailableError, consumeActorHumanAuthority, prepareDerivedActorHumanAuthority } from '@nessie/runtime'

import { agentActivityChannelWhere, mapEntitledAgentRecords } from './agent-activity.js'
import { agentOwnerPrincipalSelect, resolveReadableMailboxIds } from './agent-record.js'
import { readMemberAllowedAgentIds } from './member-agent-rules.js'
import { hasNameQuery, matchNamedRows } from './name-search.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TITLE_MAX = 300

/**
 * The agents a person is entitled to see, as `GET /api/v1/agents` answers it and
 * as the Agents page lists them.
 *
 * Entitlement inside the selected team, never ambient context: an owner or
 * admin reaches every non-system agent of that team including unbound ones,
 * everybody else reaches one through a channel they can see it working in
 * (public, or one they belong to). The team is checked before either, so
 * another team's agents are absent for an admin too
 * (docs/standards/team-model.md); nothing narrows by the caller's project.
 *
 * Shared with the assistant's `agent_list` tool, which is how it resolves the
 * `agentId` that `agent_bind_channel` / `agent_trigger_create` demand — the
 * same list the administrator picks from in the UI, so the two can never disagree.
 *
 * `includeSystemManaged` opts the Agents page into the read-only system tier
 * (the Personal Assistant and other `systemManaged` agents) so it can group
 * them under Personal / Global tabs. It is off by default, keeping the shape
 * every other caller — the `agent_list` tool included — already relies on. The
 * same channel-visibility filter still applies, so a member sees a system
 * agent only through a channel it can already reach (e.g. their own PA DM).
 */
export type AgentEntitlementScope = {
  includeSystemManaged?: boolean
  /** Organization owners and admins reach the team's shared agents, bound or not. */
  includeUnbound: boolean
  organizationId: string
  /**
   * The selected team: only its agents are listed, and the channels a record
   * lists are that team's (docs/standards/team-model.md).
   */
  teamId: string
  userId: string
  sourceActor?: AuthorizedActionContext
  /**
   * Set by `prepareAgentEntitlementScope` when the person is supervised in the
   * team with a list of agents they may use (docs/standards/member-agent-rules.md):
   * only those, and the Personal Assistant (which works for whoever talks to
   * it), are entitled.
   */
  allowedAgentIds?: readonly string[] | null
  /** Live-checked in the current request (`false` elides nested `guest_setups` subqueries). */
  viewerIsGuest?: boolean
  /** Same-request preloaded `Organization.externalOrgId`; skips redundant org lookup. */
  externalOrgId?: string | null
  /** Pre-resolved active agent-mailbox ids readable by this viewer in `teamId`. */
  readableMailboxIds?: readonly string[]
}

const canonicalScopes = new WeakSet<AgentEntitlementScope>()

/** A stable owner reference grants no access without this request's original current authority. */
export const prepareAgentEntitlementScope = async (
  prisma: PrismaClient, scope: AgentEntitlementScope,
): Promise<AgentEntitlementScope | null> => {
  const [organization, allowedAgentIds, readableMailboxIds] = await Promise.all([
    scope.externalOrgId !== undefined
      ? Promise.resolve({ externalOrgId: scope.externalOrgId })
      : prisma.organization.findUnique({ where: { id: scope.organizationId }, select: { externalOrgId: true } }),
    // A supervised member sees only the agents they may use, so a picker never
    // offers one the server would refuse.
    readMemberAllowedAgentIds(prisma, scope),
    scope.readableMailboxIds !== undefined
      ? Promise.resolve([...scope.readableMailboxIds])
      : resolveReadableMailboxIds(prisma, {
          includeAllOrgChannels: scope.includeUnbound,
          organizationId: scope.organizationId,
          teamId: scope.teamId,
          userId: scope.userId,
          ...(scope.viewerIsGuest !== undefined ? { viewerIsGuest: scope.viewerIsGuest } : {}),
        }),
  ])
  const baseScope: AgentEntitlementScope = {
    ...scope,
    ...(allowedAgentIds ? { allowedAgentIds } : {}),
    ...(readableMailboxIds !== undefined ? { readableMailboxIds } : {}),
  }
  if (!organization?.externalOrgId) return baseScope
  const actor = scope.sourceActor
  const human = actor?.actionContext.effectiveUserId
    ?? (actor?.actor.actorType === 'user' ? actor.actor.actorId : undefined)
  if (!actor || human !== scope.userId || actor.tenant.organizationId !== scope.organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== scope.teamId) return null
  let current = await consumeActorHumanAuthority(prisma, actor)
  // A receipt prepared just before its cached decision lapsed is `expired`, not
  // refused: prepare again, once (docs/standards/uoa-session-assurance.md).
  if (current.status === 'expired') {
    const again = await prepareDerivedActorHumanAuthority(actor, actor)
    current = again.actorContext ? await consumeActorHumanAuthority(prisma, again.actorContext) : again.decision
  }
  // An outage is retryable. Answering it as "no such agent" made a page that
  // had already rendered an agent drop it as deleted.
  if (current.status === 'unavailable' || current.status === 'expired') throw new AgentAccessUnavailableError()
  if (current.status !== 'allowed' || current.entitlements.kind !== 'uoa'
    || current.entitlements.userId !== scope.userId || !current.entitlements.teamIds.includes(scope.teamId)) return null
  const prepared = { ...baseScope,
    includeUnbound: ['owner', 'admin'].includes(current.entitlements.organizationRole) }
  canonicalScopes.add(prepared)
  return prepared
}

/**
 * The entitlement half of the list, on its own.
 *
 * `readAgentRecordForActor` answers the same question about ONE agent, and a
 * second `where` beside this one would be exactly the fork Rule zero names —
 * the list and the detail read would start agreeing and quietly stop.
 */
export const buildAgentEntitlementWhere = (
  scope: AgentEntitlementScope,
): Prisma.AgentWhereInput => {
  const { includeSystemManaged = false, includeUnbound, organizationId, teamId, userId } = scope
  const visibilityFilters: Prisma.AgentWhereInput[] = [
    buildVisibleAgentWhere({
      organizationId, teamId, userId, uoaMembershipVerified: canonicalScopes.has(scope),
      ...(scope.viewerIsGuest !== undefined ? { viewerIsGuest: scope.viewerIsGuest } : {}),
    }, includeUnbound),
  ]

  if (includeSystemManaged) {
    // System agents are a read-only tier, and they are app-provided — vendor
    // definitions holding no tenant secrets. Availability must not depend on a
    // binding accident: the channel-gated version of this arm made a global
    // agent whose per-user DM had not been provisioned yet (or whose binding
    // was bootstrapped for somebody else) invisible to everyone, which is
    // exactly the unreachable-capability defect. The row is listed; what a
    // caller may *do* with it is decided elsewhere. The Nessie Support author
    // only signs our replies in a reporter's direct message: it is no agent of theirs.
    visibilityFilters.push({ organizationId, systemManaged: true,
      OR: [{ systemSlug: null }, { systemSlug: { not: NESSIE_SUPPORT_AGENT_SLUG } }] })
  }

  // A deleted agent is gone for every arm. It is soft-deleted and loses its
  // bindings, so the owner's `bindings: { none: {} }` arm matched every one of
  // them: an owner's list, and every per-agent read built on this rule, brought
  // deleted agents back. A spawned helper stays reachable here on purpose — its
  // page is opened from its parent's — and the Agents list leaves it out itself.
  return {
    AND: [
      buildAgentVisibilityWhere({ organizationId, userId, uoaMembershipVerified: canonicalScopes.has(scope) }),
      ...(scope.allowedAgentIds ? [{ OR: [
        { id: { in: [...scope.allowedAgentIds] } },
        { agentKind: 'personal_assistant' as const },
      ] }] : []),
    ],
    deletedAt: null,
    organizationId,
    siteAgentInstallation: conversableSiteAgentFilter(),
    OR: visibilityFilters,
  }
}

/**
 * The joins `mapAgentRecord` reads, scoped to channels the caller can see.
 * The latest message and run are not joins: `mapEntitledAgentRecords` reads
 * them with the limit pushed into SQL, through the same channel `where`.
 */
export const agentEntitlementInclude = (scope: AgentEntitlementScope) => ({
  ownerPrincipal: agentOwnerPrincipalSelect(scope.organizationId),
  bindings: {
    where: { channel: agentActivityChannelWhere(scope) },
    orderBy: { createdAt: 'asc' },
    select: { channelId: true },
  },
} satisfies Prisma.AgentInclude)

/**
 * `agentIds` narrows the list to a search's hits (`createAgentSearchGenerator`),
 * read again through this same entitlement and returned in the hits' order:
 * the list has no text matcher of its own.
 */
export const listAgentsForUser = async (
  prisma: PrismaClient,
  userId: string,
  organizationId: string,
  teamId: string,
  includeUnbound: boolean,
  includeSystemManaged = false,
  sourceActor?: AuthorizedActionContext,
  options: {
    agentIds?: readonly string[]
    topLevelOnly?: boolean
    viewerIsGuest?: boolean
    externalOrgId?: string | null
  } = {},
): Promise<AgentRecord[]> => {
  const scope = await prepareAgentEntitlementScope(prisma, {
    sourceActor, includeSystemManaged,
    includeUnbound,
    organizationId,
    teamId,
    userId,
    ...(options.viewerIsGuest !== undefined ? { viewerIsGuest: options.viewerIsGuest } : {}),
    ...(options.externalOrgId !== undefined ? { externalOrgId: options.externalOrgId } : {}),
  })
  if (!scope) return []
  const { agentIds } = options
  if (agentIds?.length === 0) return []
  const entitled = buildAgentEntitlementWhere(scope)
  const [agents, visibleChannels] = await Promise.all([
    prisma.agent.findMany({
      where: {
        ...(agentIds ? { AND: [entitled, { id: { in: [...agentIds] } }] } : entitled),
        ...(options.topLevelOnly ? { parentAgentId: null } : {}),
      },
      include: agentEntitlementInclude(scope),
      orderBy: { createdAt: 'asc' },
    }),
    typeof prisma.channel?.findMany === 'function'
      ? prisma.channel.findMany({ where: agentActivityChannelWhere(scope), select: { id: true } })
      : Promise.resolve(undefined),
  ])
  const records = await mapEntitledAgentRecords(
    prisma, agents, scope, visibleChannels?.map((channel) => channel.id),
  )
  if (!agentIds) return records
  const byId = new Map(records.map((record) => [record.id as string, record]))
  return agentIds.flatMap((id) => byId.get(id) ?? [])
}

/**
 * One agent, through exactly the list's entitlement. Returns null for an agent
 * the caller could not have seen in the list — indistinguishable from an agent
 * that does not exist, which is the refusal every per-agent route already makes.
 */
export const findEntitledAgent = async (
  prisma: PrismaClient,
  agentId: string,
  scope: AgentEntitlementScope,
): Promise<AgentRecord | null> => {
  const prepared = await prepareAgentEntitlementScope(prisma, scope)
  if (!prepared) return null
  const [agent, visibleChannels] = await Promise.all([
    prisma.agent.findFirst({
      where: { ...buildAgentEntitlementWhere(prepared), id: agentId },
      include: agentEntitlementInclude(prepared),
    }),
    typeof prisma.channel?.findMany === 'function'
      ? prisma.channel.findMany({ where: agentActivityChannelWhere(prepared), select: { id: true } })
      : Promise.resolve(undefined),
  ])
  return agent
    ? (await mapEntitledAgentRecords(prisma, [agent], prepared, visibleChannels?.map((channel) => channel.id)))[0]!
    : null
}

/** The index is bounded; full selector catalogues keep using listAgentsForUser. */
export const listAgentsPage = async (
  prisma: PrismaClient, scope: AgentEntitlementScope,
  tab: 'mine' | 'shared' | 'built-in', query: PaginationParams = {},
) => {
  const prepared = await prepareAgentEntitlementScope(prisma, { ...scope, includeSystemManaged: true })
  if (!prepared) {
    const empty = buildPage({ rows: [], total: 0, limit: resolvePageLimit(query.limit),
      direction: query.direction, hasCursor: Boolean(query.cursor) })
    return { meta: empty.meta, data: [] as AgentRecord[] }
  }
  const tier: Prisma.AgentWhereInput = tab === 'mine'
    ? { OR: [{ agentKind: 'personal_assistant' }, { systemManaged: false, visibility: 'private' }] }
    : tab === 'built-in'
      ? { systemManaged: true, agentKind: { not: 'personal_assistant' } }
      : { systemManaged: false, agentKind: { not: 'personal_assistant' }, visibility: { not: 'private' } }
  const where: Prisma.AgentWhereInput = {
    AND: [buildAgentEntitlementWhere(prepared), tier], parentAgentId: null,
  }
  const cursor = decodeKeysetCursor(query.cursor)
  const backward = query.direction === 'backward'
  const boundary: Prisma.AgentWhereInput = cursor ? { OR: [
    { createdAt: backward ? { gt: cursor.createdAt } : { lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, id: backward ? { gt: cursor.id } : { lt: cursor.id } },
  ] } : {}
  const limit = resolvePageLimit(query.limit)
  const [total, rows] = await prisma.$transaction([
    prisma.agent.count({ where }),
    prisma.agent.findMany({ where: { AND: [where, boundary] }, include: agentEntitlementInclude(scope),
      take: limit + 1, orderBy: [{ createdAt: backward ? 'asc' : 'desc' }, { id: backward ? 'asc' : 'desc' }] }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  const page = buildPage({ rows, total, limit, direction: query.direction, hasCursor: Boolean(cursor) })
  return { meta: page.meta, data: await mapEntitledAgentRecords(prisma, page.data, scope) }
}

/** Who is asking, beyond the viewer: the same switches `listAgentsForUser` takes. */
export type AgentSearchAuthority =
  Pick<AgentEntitlementScope, 'includeSystemManaged' | 'includeUnbound' | 'sourceActor'>

const AGENT_SEARCH_SELECT = {
  id: true, name: true, role: true, agentKind: true, avatarAttachmentId: true, avatarBackgroundColor: true,
  updatedAt: true,
} as const

/**
 * The agents of the viewer's selected team whose name or role the query names,
 * best first (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, T5).
 *
 * Admission is the Agents list's own entitlement (`buildAgentEntitlementWhere`,
 * docs/standards/agent-ownership.md) in the one query that reads the rows: the
 * selected team first, then the agents this person can see. Somebody else's
 * private agent, another team's agents and a deleted agent are never read, so
 * they change nothing, and an exact id of one answers as a missing id does.
 */
export const searchEntitledAgents = async (
  prisma: PrismaClient,
  viewer: SearchViewer,
  authority: AgentSearchAuthority,
  query: Pick<GeneratorQuery, 'text' | 'exactIds'>,
  take: number,
) => {
  const exactIds = query.exactIds.filter((id) => UUID.test(id))
  if (!hasNameQuery({ text: query.text, exactIds })) return []
  const scope = await prepareAgentEntitlementScope(prisma, {
    ...authority, organizationId: viewer.organizationId, teamId: viewer.teamId, userId: viewer.userId,
  })
  if (!scope) return []
  const agents = await prisma.agent.findMany({ where: buildAgentEntitlementWhere(scope), select: AGENT_SEARCH_SELECT })
  return matchNamedRows(agents, { text: query.text, exactIds }, (agent) => ({
    id: agent.id,
    fields: [{ field: 'name', text: agent.name }, { field: 'role', text: agent.role }],
  }), take, 'any')
}

/** Agents in the shared search; also the assistant's `agent_list` when it is given a query. */
export const createAgentSearchGenerator = (
  prisma: PrismaClient,
  authority: AgentSearchAuthority,
): EntitySearchGenerator<'agent'> => ({
  kind: 'agent',
  authority: 'local',
  usesQueryVector: false,
  search: async ({ viewer, query, take }) => ({
    state: 'searched',
    hits: (await searchEntitledAgents(prisma, viewer, authority, query, take))
      .map(({ row: agent, exact, passage }): SearchHit<'agent'> => ({
        card: {
          ref: { kind: 'agent', id: agent.id },
          title: agent.name.slice(0, TITLE_MAX),
          context: agent.role ? agent.role.slice(0, TITLE_MAX) : null,
          state: null,
          updatedAt: agent.updatedAt.toISOString(),
          destination: buildEntityPath('agent', { id: agent.id }),
          visual: {
            type: 'agent',
            avatarAttachmentId: agent.avatarAttachmentId,
            avatarBackgroundColor: AgentAvatarBackgroundColorSchema.safeParse(agent.avatarBackgroundColor).data
              ?? null,
            // A Personal Assistant works for whoever talks to it: here, the viewer.
            personalAssistantPrincipalId: agent.agentKind === 'personal_assistant' ? viewer.userId : null,
            retired: false,
            role: agent.role || null,
          },
        },
        passage,
        exact,
        basis: null,
      })),
  }),
})
