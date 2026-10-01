import { isAdminRole } from '@nessie/schemas'
import { freshTeamAuthority } from '@nessie/runtime'
import { TeamScopeError } from '@nessie/db'

import type { Prisma, PrismaClient } from '@prisma/client'
import type {
  AppAgentAccessRecord,
  AuthorizedActionContext,
  McpServerScopeType,
} from '@nessie/schemas'
import {
  buildAccessibleChannelWhere,
  buildAgentVisibilityWhere,
} from '@nessie/team-admin'
import {
  fingerprintMcpToolDescriptor,
} from '../mcp-tool-grant-fingerprint.js'
import { isMcpOperationAllowed } from '../mcp-tool-access.js'
import { mcpToolDescriptorAnnotationsFromMetadata } from '../mcp-tool-registry-projection.js'


/**
 * "Which of my agents can actually use this app" — the question the detail
 * page's *Agents with access* tab exists to answer.
 *
 * The rule is the run-time exposure rule stated at agent granularity. The
 * effective policy predicate is shared with runtime MCP exposure; only the
 * scope-reach projection differs:
 *
 * - A run's team/project come from the channel it happens in, so an agent's
 *   reach is the set of channels it is bound to.
 * - A user-scoped install reaches runs requested by the installing user, and
 *   in those runs every agent the person talks to may use it unless a tool is
 *   explicitly denied. Here the caller stands in for that requesting user.
 */

export type AppAccessInstance = {
  id: string
  scopeType: McpServerScopeType
  scopeId: string
}

export type AppAccessRegistryRow = {
  description: string
  id: string
  inputSchema: unknown
  mcpInstanceId: string | null
  enabled: boolean
  status: string
  metadata: unknown
  outputSchema: unknown
  toolId: string
  transportConfig: unknown
}

type AccessAgent = {
  id: string
  name: string
  role: string
  agentKind: string
  toolPolicy: unknown
  bindings: Array<{ channel: { id: string; teamId: string; projectId: string } }>
}

const jsonRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}

const requiresExplicitGrant = (metadata: unknown): boolean =>
  jsonRecord(metadata).requiresExplicitGrant === true

const mcpDescriptorName = (row: AppAccessRegistryRow): string | null => {
  const configuredName = jsonRecord(row.transportConfig).toolName
  if (typeof configuredName === 'string' && configuredName.length > 0) {
    return configuredName
  }
  const separator = row.toolId.lastIndexOf(':')
  return separator >= 0 && separator < row.toolId.length - 1
    ? row.toolId.slice(separator + 1)
    : null
}

const descriptorFingerprint = (row: AppAccessRegistryRow): string | null => {
  const name = mcpDescriptorName(row)
  return name
    ? fingerprintMcpToolDescriptor({
        annotations: mcpToolDescriptorAnnotationsFromMetadata(row.metadata),
        description: row.description,
        inputSchema: row.inputSchema,
        name,
        outputSchema: row.outputSchema,
      })
    : null
}

const scopeReachesAgent = (
  instance: AppAccessInstance,
  agent: AccessAgent,
  effectiveUserId: string,
): boolean => {
  switch (instance.scopeType) {
    case 'system':
    case 'organization':
      return true
    case 'project':
      return agent.bindings.some((b) => b.channel.projectId === instance.scopeId)
    case 'team':
      return agent.bindings.some((b) => b.channel.teamId === instance.scopeId)
    case 'channel':
      return agent.bindings.some((b) => b.channel.id === instance.scopeId)
    case 'user':
      return instance.scopeId === effectiveUserId
  }
}

const agentCanUseApp = (
  agent: AccessAgent,
  instances: readonly AppAccessInstance[],
  rowsByInstance: Map<string, AppAccessRegistryRow[]>,
  directGrantsByAgentId: Map<string, Array<{
    config: unknown
    state: string
    toolId: string
  }>>,
  effectiveUserId: string,
): boolean =>
  instances.some((instance) => {
    if (!scopeReachesAgent(instance, agent, effectiveUserId)) return false
    return (rowsByInstance.get(instance.id) ?? []).some((row) => {
      const fingerprint = descriptorFingerprint(row)
      return isMcpOperationAllowed(jsonRecord(agent.toolPolicy) as Record<string, boolean>,
        row.id, instance.scopeType, row.metadata,
        (directGrantsByAgentId.get(agent.id) ?? []).filter((grant) => grant.toolId === row.id)
          .map((grant) => ({ ...grant, agentId: agent.id })), agent.id, fingerprint ?? '')
    })
  })

/**
 * Only tools that are actually callable count: a `pending_review` projection
 * is a capability the app has, not access an agent holds.
 */
const callableRowsByInstance = (
  rows: readonly AppAccessRegistryRow[],
): Map<string, AppAccessRegistryRow[]> => {
  const byInstance = new Map<string, AppAccessRegistryRow[]>()
  for (const row of rows) {
    if (!row.mcpInstanceId || !row.enabled || row.status !== 'active') continue
    const existing = byInstance.get(row.mcpInstanceId)
    if (existing) existing.push(row)
    else byInstance.set(row.mcpInstanceId, [row])
  }
  return byInstance
}

/**
 * The channels this caller may see an agent working in, from the one predicate
 * that decides it for `GET /api/agents` and the Agents page.
 *
 * Imported rather than restated on purpose: `/api/apps/:slug` is
 * member-readable and must not name an agent the agents list would withhold,
 * so if that rule ever changes this surface has to change with it. A copy here
 * would drift silently and leak exactly the agents the original started hiding.
 */
const visibleChannelWhere = async (
  actorContext: AuthorizedActionContext,
): Promise<Prisma.ChannelWhereInput> =>
  buildAccessibleChannelWhere({
    organizationId: actorContext.tenant.organizationId,
    userId: actorContext.actor.actorId,
  })

/**
 * The agents this caller is entitled to see, narrowed to the ones a person
 * grants app access to: shared agents plus the one system-managed personal
 * assistant (sub-agents and other system-managed records are not).
 *
 * Entitlement is `GET /api/agents`' rule, not the owner-only tool-policy
 * target list: an agent is reachable through a channel the caller can see it
 * working in, and an owner additionally reaches unbound agents. Nothing
 * narrows by the session's project or team.
 */
const accessCandidateWhere = async (
  actorContext: AuthorizedActionContext,
): Promise<Prisma.AgentWhereInput> => {
  const original = await freshTeamAuthority()
  if (original.scope.organizationId !== actorContext.tenant.organizationId
    || original.scope.principalKind !== 'user' || original.scope.principalId !== actorContext.actor.actorId) {
    throw new TeamScopeError()
  }
  const channelWhere = await visibleChannelWhere(actorContext)
  const reachable: Prisma.AgentWhereInput[] = [
    { bindings: { some: { channel: channelWhere } } },
  ]
  if (isAdminRole(original.organizationRole)) reachable.push({ bindings: { none: {} } })
  return {
    organizationId: actorContext.tenant.organizationId, teamId: original.scope.teamId,
    AND: [
      // The app detail is member-readable, so it must compose the same private
      // visibility fence as GET /api/agents. In particular, an org owner can
      // reach every channel but never another member's private agent.
      buildAgentVisibilityWhere({
        organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
      }),
      {
        OR: [
          { agentKind: 'personal_assistant', systemManaged: true },
          { agentKind: 'shared', systemManaged: false },
        ],
      },
      { OR: reachable },
    ],
  }
}

export const listAgentsWithAppAccess = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  instances: readonly AppAccessInstance[],
  registryRows: readonly AppAccessRegistryRow[],
): Promise<AppAgentAccessRecord[]> => {
  const rowsByInstance = callableRowsByInstance(registryRows)
  if (instances.length === 0 || rowsByInstance.size === 0) return []

  // Bindings are loaded unfiltered on purpose. Whether the caller may see this
  // agent at all is settled by the `where` above; whether the app's install
  // scope reaches it is a fact about the agent, and narrowing its bindings to
  // the caller's own channels would answer "no access" for an agent that
  // plainly has it. The channels themselves are never rendered.
  const agents = await prisma.agent.findMany({
    where: await accessCandidateWhere(actorContext),
    orderBy: [{ agentKind: 'asc' }, { name: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      name: true,
      role: true,
      agentKind: true,
      toolPolicy: true,
      bindings: {
        select: {
          channel: { select: { id: true, teamId: true, projectId: true } },
        },
      },
    },
  })

  const protectedToolIds = registryRows
    .filter((row) => requiresExplicitGrant(row.metadata))
    .map((row) => row.id)
  const directGrants = protectedToolIds.length === 0 || agents.length === 0
    ? []
    : await prisma.toolGrant.findMany({
        where: {
          agentId: { in: agents.map((agent) => agent.id) },
          roleId: null,
          state: 'allowed',
          toolId: { in: protectedToolIds },
        },
        select: { agentId: true, config: true, state: true, toolId: true },
      })
  const directGrantsByAgentId = new Map<string, Array<{
    config: unknown
    state: string
    toolId: string
  }>>()
  for (const grant of directGrants) {
    if (!grant.agentId) continue
    const grants = directGrantsByAgentId.get(grant.agentId)
    if (grants) grants.push(grant)
    else directGrantsByAgentId.set(grant.agentId, [grant])
  }

  return agents
    .filter((agent) =>
      agentCanUseApp(
        agent,
        instances,
        rowsByInstance,
        directGrantsByAgentId,
        actorContext.actor.actorId,
      ))
    .map((agent) => ({
      agentId: agent.id,
      name: agent.name,
      role: agent.role,
    }))
}
