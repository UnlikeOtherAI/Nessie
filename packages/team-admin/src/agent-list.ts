import { Prisma, type PrismaClient } from '@prisma/client'
import { buildAgentVisibilityWhere, buildVisibleAgentWhere } from '@nessie/db'
import { isAdminRole, type AgentRecord } from '@nessie/schemas'
import { freshTeamAuthority } from '@nessie/runtime'
import { TeamScopeError } from '@nessie/db'
import { agentActivityInclude } from './agent-activity.js'

import {
  mapAgentRecord,
  withLiveAgentOwners,
  withLiveAgentOwner,
} from './agent-record.js'

/**
 * The agents a person is entitled to see, as `GET /api/agents` answers it and
 * as the Agents page lists them.
 *
 * The original Team is the content boundary. Owners and admins manage shared
 * agents there, including unbound ones. Everybody else reaches an agent through
 * a room they may read. Private agents always require the original owner.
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
  /** Management includes unbound shared agents inside the original Team. */
  includeUnbound: boolean
  organizationId: string
  userId: string
}

/**
 * The entitlement half of the list, on its own.
 *
 * `readAgentRecordForActor` answers the same question about ONE agent, and a
 * second `where` beside this one would be exactly the fork Rule zero names —
 * the list and the detail read would start agreeing and quietly stop.
 */
export const buildAgentEntitlementWhere = async (
  scope: AgentEntitlementScope,
): Promise<Prisma.AgentWhereInput> => {
  const { includeSystemManaged = false, includeUnbound, organizationId, userId } = scope
  const visibilityFilters: Prisma.AgentWhereInput[] = [
    buildVisibleAgentWhere({ organizationId, userId }),
  ]

  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== organizationId
    || authority.scope.principalKind !== 'user' || authority.scope.principalId !== userId) throw new TeamScopeError()
  if (includeUnbound && isAdminRole(authority.organizationRole)) {
    // Management can discover shared definitions and unbound agents in this
    // Team. Their channel activity retains its own disclosure rules.
    visibilityFilters.push(
      { systemManaged: false, bindings: { some: { channel: { organizationId } } } },
      { systemManaged: false, bindings: { none: {} } },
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
    teamId: authority.scope.teamId,
    OR: visibilityFilters,
  }
}

/** The joins `mapAgentRecord` reads, scoped to the original person's visible rooms. */
export const agentEntitlementInclude = (scope: AgentEntitlementScope) => agentActivityInclude(scope)

export const listAgentsForUser = async (
  prisma: PrismaClient,
  userId: string,
  organizationId: string,
  includeUnbound: boolean,
  includeSystemManaged = false,
): Promise<AgentRecord[]> => {
  const scope: AgentEntitlementScope = {
    includeSystemManaged,
    includeUnbound,
    organizationId,
    userId,
  }
  const agents = await prisma.agent.findMany({
    where: await buildAgentEntitlementWhere(scope),
    include: await agentEntitlementInclude(scope),
    orderBy: { createdAt: 'asc' },
  })

  return withLiveAgentOwners(agents.map(mapAgentRecord), organizationId)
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
    where: { ...await buildAgentEntitlementWhere(scope), id: agentId },
    include: await agentEntitlementInclude(scope),
  })
  return agent ? withLiveAgentOwner(mapAgentRecord(agent), scope.organizationId) : null
}
