import { Prisma, type PrismaClient } from '@prisma/client'
import { agentInSelectedTeamWhere, buildAgentVisibilityWhere, buildVisibleAgentWhere } from '@nessie/db'
import { buildPage, decodeKeysetCursor, resolvePageLimit, type PaginationParams, type AgentRecord,
  type UoaSessionIdentity } from '@nessie/schemas'

import {
  buildAccessibleChannelWhere,
  mapAgentRecord,
} from './agent-record.js'
import { resolveAgentOwnerProfiles } from './agent-owner-read.js'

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
  uoaIdentity?: UoaSessionIdentity
  userId: string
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
    buildVisibleAgentWhere({ organizationId, teamId, userId }),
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
    AND: [buildAgentVisibilityWhere({ organizationId, userId })],
    deletedAt: null,
    organizationId,
    OR: visibilityFilters,
  }
}

/** The joins `mapAgentRecord` reads, scoped to channels the caller can see. */
export const agentEntitlementInclude = (scope: AgentEntitlementScope) => {
  const visibleChannelWhere = buildAccessibleChannelWhere({
    includeAllOrgChannels: scope.includeUnbound,
    organizationId: scope.organizationId,
    teamId: scope.teamId,
    userId: scope.userId,
  })
  return {
    bindings: {
      where: { channel: visibleChannelWhere },
      orderBy: { createdAt: 'asc' },
      select: { channelId: true },
    },
    messages: {
      where: { thread: { channel: visibleChannelWhere } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
      take: 1,
    },
    runs: {
      include: {
        toolCalls: {
          orderBy: { startedAt: 'desc' },
          select: {
            endedAt: true,
            startedAt: true,
            toolName: true,
          },
          take: 1,
        },
      },
      where: { thread: { channel: visibleChannelWhere } },
      orderBy: { createdAt: 'desc' },
      take: 1,
    },
  } satisfies Prisma.AgentInclude
}

const mapAgentRecords = async (
  prisma: PrismaClient,
  rows: Parameters<typeof mapAgentRecord>[0][],
  scope: AgentEntitlementScope,
): Promise<AgentRecord[]> => {
  const owners = await resolveAgentOwnerProfiles(prisma, {
    organizationId: scope.organizationId,
    ownerUserIds: rows.flatMap((row) => row.ownerUserId ? [row.ownerUserId] : []),
    teamId: scope.teamId,
    ...(scope.uoaIdentity ? { uoaIdentity: scope.uoaIdentity } : {}),
  })
  return rows.map((row) => mapAgentRecord(row,
    row.ownerUserId
      ? owners.get(row.ownerUserId) ?? { userId: row.ownerUserId, ownerState: 'unknown' }
      : null))
}

export const listAgentsForUser = async (
  prisma: PrismaClient,
  userId: string,
  organizationId: string,
  teamId: string,
  includeUnbound: boolean,
  includeSystemManaged = false,
  uoaIdentity?: UoaSessionIdentity,
): Promise<AgentRecord[]> => {
  const scope: AgentEntitlementScope = {
    includeSystemManaged,
    includeUnbound,
    organizationId,
    teamId,
    ...(uoaIdentity ? { uoaIdentity } : {}),
    userId,
  }
  const agents = await prisma.agent.findMany({
    where: buildAgentEntitlementWhere(scope),
    include: agentEntitlementInclude(scope),
    orderBy: { createdAt: 'asc' },
  })

  return mapAgentRecords(prisma, agents, scope)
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
  const agent = await prisma.agent.findFirst({
    where: { ...buildAgentEntitlementWhere(scope), id: agentId },
    include: agentEntitlementInclude(scope),
  })
  return agent ? (await mapAgentRecords(prisma, [agent], scope))[0] ?? null : null
}

/** The index is bounded; full selector catalogues keep using listAgentsForUser. */
export const listAgentsPage = async (
  prisma: PrismaClient, scope: AgentEntitlementScope,
  tab: 'mine' | 'shared' | 'built-in', query: PaginationParams = {},
) => {
  const tier: Prisma.AgentWhereInput = tab === 'mine'
    ? { OR: [{ agentKind: 'personal_assistant' }, { systemManaged: false, visibility: 'private' }] }
    : tab === 'built-in'
      ? { systemManaged: true, agentKind: { not: 'personal_assistant' } }
      : { systemManaged: false, agentKind: { not: 'personal_assistant' }, visibility: { not: 'private' } }
  const where: Prisma.AgentWhereInput = {
    AND: [buildAgentEntitlementWhere({ ...scope, includeSystemManaged: true }), tier], parentAgentId: null,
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
  return { meta: page.meta, data: await mapAgentRecords(prisma, page.data, scope) }
}
