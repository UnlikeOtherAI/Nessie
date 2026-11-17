import { Prisma, type PrismaClient } from '@prisma/client'
import { agentInSelectedTeamWhere, buildAgentVisibilityWhere, buildVisibleAgentWhere } from '@nessie/db'
import { AgentListRowSchema, buildPage, buildPageWith, decodeKeysetCursor, resolvePageLimit, type PaginationParams, type AgentRecord, type AuthorizedActionContext } from '@nessie/schemas'
import { AgentAccessUnavailableError, consumeActorHumanAuthority, prepareDerivedActorHumanAuthority,
  liveEntitlementsMatchReader, type LiveEntitlements } from '@nessie/runtime'

import { agentActivityChannelWhere, mapEntitledAgentRecords, type AgentRecordReadOptions } from './agent-activity.js'
import { agentOwnerPrincipalSelect, readAgentAvatarBackgroundColor, resolveAgentOwner } from './agent-record.js'
import { readAgentListRows } from './agent-list-row-read.js'

/**
 * The agents a person is entitled to see, as `GET /api/agents` answers it and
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
}

const canonicalScopes = new WeakSet<AgentEntitlementScope>()

/** A stable owner reference grants no access without this request's original current authority. */
export const prepareAgentEntitlementScope = async (
  prisma: PrismaClient, scope: AgentEntitlementScope,
  verified?: LiveEntitlements,
): Promise<AgentEntitlementScope | null> => {
  if (verified !== undefined) {
    if (!liveEntitlementsMatchReader(verified, scope.organizationId, scope.userId, scope.teamId)) return null
    if (verified.kind !== 'uoa') return scope
    const prepared = { ...scope, includeUnbound: ['owner', 'admin'].includes(verified.organizationRole) }
    canonicalScopes.add(prepared)
    return prepared
  }
  const organization = await prisma.organization.findUnique({ where: { id: scope.organizationId },
    select: { externalOrgId: true } })
  if (!organization?.externalOrgId) return scope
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
  const prepared = { ...scope, includeUnbound: ['owner', 'admin'].includes(current.entitlements.organizationRole) }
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
  const person = { organizationId, userId, uoaMembershipVerified: canonicalScopes.has(scope) }
  const privacy = buildAgentVisibilityWhere(person)
  const ordinary = buildVisibleAgentWhere({ ...person, teamId })
  // The audience helper includes the same org/deletion/privacy fences that
  // enclose every arm here. Remove only structurally identical, implied
  // predicates; retain its channel/ownership audience verbatim. Repeating the
  // website anti-join inside an OR made the member count trigger costly JIT.
  const implied = { organizationId, deletedAt: null, siteAgentInstallation: privacy.siteAgentInstallation }
  for (const key of ['organizationId', 'deletedAt', 'siteAgentInstallation'] as const) {
    if (JSON.stringify(ordinary[key]) === JSON.stringify(implied[key])) delete ordinary[key]
  }
  if (ordinary.AND) ordinary.AND = (Array.isArray(ordinary.AND) ? ordinary.AND : [ordinary.AND])
    .filter(clause => JSON.stringify(clause) !== JSON.stringify(privacy))
  // For managers the ordinary audience is already a subset of the unbound arm.
  // Keeping both forces PostgreSQL to cost (and sometimes JIT) redundant channel
  // and membership subplans even though that arm cannot add a single row.
  const visibilityFilters: Prisma.AgentWhereInput[] = includeUnbound ? [] : [
    ordinary,
  ]

  if (includeUnbound) {
    // Organization owners and admins widen the ordinary entitlement to every
    // agent of the selected team, including private-channel and unbound
    // agents. This remains an additional route-only arm, not part of the
    // shared member rule.
    visibilityFilters.push(
      { systemManaged: false, AND: [agentInSelectedTeamWhere(teamId)] },
    )
  }
  if (includeSystemManaged) {
    // System agents are a read-only tier, and they are app-provided — vendor
    // definitions holding no tenant secrets. Availability must not depend on a
    // binding accident: the channel-gated version of this arm made a global
    // agent whose per-user DM had not been provisioned yet (or whose binding
    // was bootstrapped for somebody else) invisible to everyone, which is
    // exactly the unreachable-capability defect. The row is listed; what a
    // caller may *do* with it is decided elsewhere.
    visibilityFilters.push({ organizationId, systemManaged: true })
  }

  // A deleted agent is gone for every arm. It is soft-deleted and loses its
  // bindings, so the owner's `bindings: { none: {} }` arm matched every one of
  // them: an owner's list, and every per-agent read built on this rule, brought
  // deleted agents back. A spawned helper stays reachable here on purpose — its
  // page is opened from its parent's — and the Agents list leaves it out itself.
  return {
    AND: [privacy],
    deletedAt: null,
    organizationId,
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

export const listAgentsForUser = async (
  prisma: PrismaClient,
  userId: string,
  organizationId: string,
  teamId: string,
  includeUnbound: boolean,
  includeSystemManaged = false,
  sourceActor?: AuthorizedActionContext,
  options: AgentRecordReadOptions = {},
): Promise<AgentRecord[]> => {
  const scope = await prepareAgentEntitlementScope(prisma, {
    sourceActor, includeSystemManaged,
    includeUnbound,
    organizationId,
    teamId,
    userId,
  })
  if (!scope) return []
  const agents = await prisma.agent.findMany({
    where: buildAgentEntitlementWhere(scope),
    include: agentEntitlementInclude(scope),
    ...(options.instructions === false ? { omit: { systemPrompt: true, speakingStyle: true } } : {}),
    orderBy: { createdAt: 'asc' },
  })

  return mapEntitledAgentRecords(prisma, agents, scope, options)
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
  return findEntitledAgentWithPreparedScope(prisma, agentId, prepared)
}

/** Reuse this request's prepared scope for entitlement, channel joins and activity. */
export const findEntitledAgentWithPreparedScope = async (
  prisma: PrismaClient,
  agentId: string,
  scope: AgentEntitlementScope,
  options: AgentRecordReadOptions = {},
): Promise<AgentRecord | null> => {
  const agent = await prisma.agent.findFirst({
    where: { ...buildAgentEntitlementWhere(scope), id: agentId },
    include: agentEntitlementInclude(scope),
    ...(options.instructions === false ? { omit: { systemPrompt: true, speakingStyle: true } } : {}),
  })
  return agent ? (await mapEntitledAgentRecords(prisma, [agent], scope, options))[0]! : null
}

export type AgentListTab = 'all' | 'mine' | 'shared' | 'built-in'
export type AgentListQuery = PaginationParams & {
  /** Already trimmed: a case-insensitive substring of the agent's name or role. */
  q?: string
  /** Cached admin bundles still parse catalogue records; new callers request list rows. */
  catalogue?: boolean
}

/**
 * The one list's cursor names its last row by sort key (`lower(name)`, id).
 * It is opaque to clients; JSON inside base64url keeps a `|` in a name safe.
 */
const encodeNameCursor = (row: { sortName: string; id: string }): string =>
  Buffer.from(JSON.stringify([row.sortName, row.id])).toString('base64url')

const decodeNameCursor = (cursor: string | undefined): { sortName: string; id: string } | null => {
  if (!cursor) return null
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (!Array.isArray(value) || value.length !== 2) return null
    const [sortName, id] = value as unknown[]
    return typeof sortName === 'string' && typeof id === 'string' && UUID.test(id) ? { sortName, id } : null
  } catch {
    return null
  }
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const listTabWhere = (tab: AgentListTab): Prisma.AgentWhereInput => tab === 'mine'
  ? { OR: [{ agentKind: 'personal_assistant' }, { systemManaged: false, visibility: 'private' }] }
  : tab === 'built-in'
    ? { systemManaged: true, agentKind: { not: 'personal_assistant' } }
    : tab === 'shared'
      ? { systemManaged: false, agentKind: { not: 'personal_assistant' }, visibility: { not: 'private' } }
      // Everything the three tabs listed between them, once: the entitlement decides alone.
      : {}

/**
 * The Agents page, bounded. `all` is the one list — every top-level agent the
 * caller is entitled to in the selected team, ordered by name — and the three
 * older tabs still answer for an admin bundle from before it (a deploy serves
 * both). Full selector catalogues keep using listAgentsForUser.
 */
export const listAgentsPage = async (
  prisma: PrismaClient, scope: AgentEntitlementScope,
  tab: AgentListTab, query: AgentListQuery = {},
  verified?: LiveEntitlements,
) => {
  const prepared = await prepareAgentEntitlementScope(prisma, { ...scope, includeSystemManaged: true }, verified)
  const limit = resolvePageLimit(query.limit)
  if (!prepared) {
    const empty = buildPage({ rows: [], total: 0, limit,
      direction: query.direction, hasCursor: Boolean(query.cursor) })
    return { meta: empty.meta, data: [] as AgentRecord[] }
  }
  // Prisma's `contains` is a LIKE pattern and does not escape it: `%` or `_`
  // typed into the search box would match every agent.
  const literal = query.q?.replace(/[\\%_]/g, (character) => `\\${character}`)
  const search: Prisma.AgentWhereInput = literal ? { OR: [
    { name: { contains: literal, mode: 'insensitive' } },
    { role: { contains: literal, mode: 'insensitive' } },
  ] } : {}
  const where: Prisma.AgentWhereInput = {
    AND: [buildAgentEntitlementWhere(prepared), listTabWhere(tab), search], parentAgentId: null,
  }
  const backward = query.direction === 'backward'
  if (tab === 'all') {
    const page = await listByName(prisma, where, prepared, { ...query, limit })
    return page
  }
  const cursor = decodeKeysetCursor(query.cursor)
  const boundary: Prisma.AgentWhereInput = cursor ? { OR: [
    { createdAt: backward ? { gt: cursor.createdAt } : { lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, id: backward ? { gt: cursor.id } : { lt: cursor.id } },
  ] } : {}
  const [total, rows] = await prisma.$transaction([
    prisma.agent.count({ where }),
    prisma.agent.findMany({ where: { AND: [where, boundary] }, include: agentEntitlementInclude(prepared),
      omit: LIST_ROW_OMIT, take: limit + 1,
      orderBy: [{ createdAt: backward ? 'asc' : 'desc' }, { id: backward ? 'asc' : 'desc' }] }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  const page = buildPage({ rows, total, limit, direction: query.direction, hasCursor: Boolean(cursor) })
  return { meta: page.meta, data: await mapEntitledAgentRecords(prisma, page.data, prepared, LIST_ROW) }
}

/**
 * A list row is what the Agents table draws: no activity probes (see
 * `AgentRecordReadOptions`) and no instructions, which are the bulk of a
 * record and are read with the agent itself (`GET /api/agents/:id`).
 */
const LIST_ROW: AgentRecordReadOptions = { activity: false, instructions: false }
const LIST_ROW_OMIT = { systemPrompt: true, speakingStyle: true } satisfies Prisma.AgentOmit

/** SQL paging uses the database-generated lower(name) key and the canonical entitlement. */
const listByName = async (
  prisma: PrismaClient, where: Prisma.AgentWhereInput, scope: AgentEntitlementScope,
  query: AgentListQuery & { limit: number },
) => {
  const cursor = decodeNameCursor(query.cursor)
  const backward = query.direction === 'backward'
  const boundary: Prisma.AgentWhereInput = cursor ? { OR: [
    { listSortName: backward ? { lt: cursor.sortName } : { gt: cursor.sortName } },
    { listSortName: cursor.sortName, id: backward ? { lt: cursor.id } : { gt: cursor.id } },
  ] } : {}
  const read = {
    where: { AND: [where, boundary] }, take: query.limit + 1,
    orderBy: [{ listSortName: backward ? 'desc' : 'asc' }, { id: backward ? 'desc' : 'asc' }],
  } satisfies Prisma.AgentFindManyArgs
  if (query.catalogue) {
    const [total, records] = await Promise.all([prisma.agent.count({ where }), prisma.agent.findMany({ ...read,
      include: agentEntitlementInclude(scope), omit: LIST_ROW_OMIT,
    })])
    const page = buildPageWith({ rows: records.map(row => ({ ...row, sortName: row.listSortName })),
      total, limit: query.limit, direction: query.direction, hasCursor: Boolean(cursor) }, encodeNameCursor)
    return { meta: page.meta, availabilityAgents: [],
      data: await mapEntitledAgentRecords(prisma, page.data, scope, LIST_ROW) }
  }
  const { total, rows } = await readAgentListRows(prisma, where, scope.organizationId,
    scope.teamId, query.limit, backward, cursor)
  const keyed = rows.map(row => ({ ...row, sortName: row.listSortName }))
  const page = buildPageWith({ rows: keyed, total, limit: query.limit, direction: query.direction,
    hasCursor: Boolean(cursor) }, encodeNameCursor)
  const availabilityAgents = page.data.map(row => ({
    id: row.id, localInferenceBindingId: row.localInferenceBindingId, ownerUserId: row.ownerUserId,
    provider: row.provider, model: row.model, teamId: row.teamId, visibility: row.visibility,
    systemManaged: row.systemManaged, agentKind: row.agentKind, systemSlug: row.systemSlug,
  }))
  return { meta: page.meta, availabilityAgents, data: page.data.map(({ sortName: _sortName, listSortName: _listSortName,
    ownerPrincipal, provider, localInferenceBindingId, avatarAttachmentId, avatarBackgroundColor, ...record }) =>
    AgentListRowSchema.parse({
    ...record, owner: resolveAgentOwner(record.ownerUserId, ownerPrincipal),
    provider: provider ?? undefined, localInferenceBindingId: localInferenceBindingId ?? undefined,
    avatarAttachmentId: avatarAttachmentId ?? undefined,
    avatarBackgroundColor: readAgentAvatarBackgroundColor(avatarBackgroundColor),
  })) }
}
