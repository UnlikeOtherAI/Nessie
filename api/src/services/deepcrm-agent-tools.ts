import { isAdminActor } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere } from '@nessie/db'
import {
  deepCrmToolClassFromMetadata,
  fingerprintMcpToolDescriptor,
  isCurrentAllowedMcpToolGrant,
  isMcpRegistryRowExposed,
  mcpToolDescriptorAnnotationsFromMetadata,
  type McpRunScopeContext,
} from '@nessie/mcp-manage'
import {
  DEEP_CRM_PRODUCT_SLUG,
  DeepCrmAgentToolsResponseSchema,
  DeepCrmSyncStateSchema,
  DeepCrmToolGroupsResponseSchema,
  type AuthorizedActionContext,
  type DeepCrmAgentToolsResponse,
  type DeepCrmToolAccess,
  type DeepCrmToolGroupsResponse,
} from '@nessie/schemas'
import { canEditAgent, isUoaConfigured, readUoaTeamName } from '@nessie/team-admin'

import { visibleCommsTeamIds } from './comms/access.js'

/**
 * `GET /api/integrations/products/deep-crm/agent-tools?agentId=` — the
 * member-safe read of an agent's DeepCRM tools, one section per team, one
 * group per DeepCRM group (grants-and-picker.md → "Reads and writes").
 *
 * `/api/mcp/tools` is organisation-management and carries transport configuration, so this
 * read is assembled field by field from narrow selects: no endpoint,
 * credential reference or transport config has a field to be emitted through.
 * `enabled` is `isMcpRegistryRowExposed` over an in-scope context, so the
 * picker and the worker never disagree about an agent's tools.
 */

type ToolRow = {
  id: string
  toolId: string
  description: string
  inputSchema: unknown
  outputSchema: unknown
  metadata: unknown
  transportConfig: unknown
  mcpInstanceId: string | null
}

/** DeepCRM's description as a picker row shows it, the length `loadAgentToolCatalog` summarises to. */
const summarise = (value: string): string => {
  const text = value.trim().replace(/\s+/g, ' ')
  return text.length > 240 ? `${text.slice(0, 237)}…` : text
}

/** The name the model calls: the worker's allocator gives a managed tool `mcp_<name>`, never a suffix. */
const exposedNameFor = (name: string): string =>
  `mcp_${name.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 60) || 'tool'}`

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** The original tool name exactly as the worker and the grant writer resolve it. */
const toolNameOf = (row: Pick<ToolRow, 'toolId' | 'transportConfig'>): string => {
  const configured = record(row.transportConfig).toolName
  if (typeof configured === 'string' && configured.length > 0) return configured
  return row.toolId.slice(row.toolId.lastIndexOf(':') + 1)
}

const OTHER_GROUP = { id: 'other', label: 'Other', order: 999 }

type DeepCrmGroup = { id: string; label: string; order: number }

type DeepCrmTeamLabel = {
  id: string
  name: string | null
  externalOrgId: string | null
  externalTeamId: string | null
  project: { organization: { externalOrgId: string | null } }
  systemManaged?: boolean
}

const currentDeepCrmTeamName = async (
  team: DeepCrmTeamLabel,
  actorContext: AuthorizedActionContext,
  readTeamName: typeof readUoaTeamName,
): Promise<string | null> => {
  const orgExternalId = team.project.organization.externalOrgId
  if (team.systemManaged && !team.externalOrgId && !team.externalTeamId) return team.name
  const bound = Boolean(orgExternalId || team.externalOrgId || team.externalTeamId)
  if (!bound) return isUoaConfigured() ? null : team.name
  const identity = actorContext.actionContext.uoaIdentity
  if (!orgExternalId || !team.externalOrgId || !team.externalTeamId
    || team.externalOrgId !== orgExternalId || !identity || identity.organizationId !== orgExternalId) return null
  return readTeamName({ externalOrgId: orgExternalId, externalTeamId: team.externalTeamId }, identity)
}

/** DeepCRM's list order, by tool name, as the last projection stored it. */
const listOrder = (discoveredTools: unknown): Map<unknown, number> =>
  new Map((Array.isArray(discoveredTools) ? discoveredTools : [])
    .map((tool, index) => [record(tool).name, index] as const))

/**
 * Rows in DeepCRM's own order, bucketed by DeepCRM's group and the groups in
 * DeepCRM's `order`: one rule for every surface that draws DeepCRM by group.
 */
const byGroup = <T>(
  entries: Array<{ group: DeepCrmGroup; position: number; name: string; value: T }>,
): Array<DeepCrmGroup & { values: T[] }> => {
  const groups = new Map<string, DeepCrmGroup & { values: T[] }>()
  for (const entry of [...entries].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))) {
    const group = groups.get(entry.group.id) ?? { ...entry.group, values: [] }
    group.values.push(entry.value)
    groups.set(entry.group.id, group)
  }
  return [...groups.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
}

/** A run in the team, as the worker scopes one: the team is reachable, nothing else matters here. */
const inScope = (agentKind: 'personal_assistant' | 'shared', teamId: string): McpRunScopeContext => ({
  agentKind,
  effectiveUserId: null,
  isPersonalAssistantPresence: false,
  channelId: '',
  teamId,
  projectId: null,
  accessibleTeamIds: [teamId],
  accessibleProjectIds: [],
  accessibleChannelIds: [],
  authorizedOrganization: true,
})

/**
 * Null when the caller may not see the agent. The organisation's Personal
 * Assistant is readable by every member: it is `systemManaged`, which the
 * ordinary visibility rule leaves out.
 */
export const loadDeepCrmAgentTools = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  agentId: string,
  readTeamName: typeof readUoaTeamName = readUoaTeamName,
): Promise<DeepCrmAgentToolsResponse | null> => {
  const organizationId = actorContext.tenant.organizationId
  const userId = actorContext.actor.actorId
  const agent = await prisma.agent.findFirst({
    where: {
      id: agentId,
      OR: [
        { organizationId, agentKind: 'personal_assistant', systemManaged: true, deletedAt: null },
        { agentKind: { not: 'personal_assistant' },
          ...buildVisibleAgentWhere({ organizationId, teamId: actorContext.tenant.teamId ?? null, userId }) },
      ],
    },
    select: {
      agentKind: true, id: true, organizationId: true, ownerUserId: true,
      systemManaged: true, toolPolicy: true, visibility: true,
    },
  })
  if (!agent) return null
  const agentKind = agent.agentKind === 'personal_assistant' ? 'personal_assistant' : 'shared'
  const viewerCanEdit = await canEditAgent(prisma, {
    organizationId,
    userId,
    ...(actorContext.actionContext.uoaIdentity ? { uoaIdentity: actorContext.actionContext.uoaIdentity } : {}),
  }, agent)

  const teamIds = await visibleCommsTeamIds(prisma, actorContext)
  const instances = teamIds.length === 0 ? [] : await prisma.mcpServerInstance.findMany({
    where: {
      organizationId,
      scopeType: 'team',
      scopeId: { in: teamIds },
      catalogEntry: {
        name: DEEP_CRM_PRODUCT_SLUG,
        organizationId: null,
        visibility: 'public',
        integratedProducts: { some: { slug: DEEP_CRM_PRODUCT_SLUG } },
      },
    },
    select: { id: true, scopeId: true, discoveredTools: true },
  })
  const instanceIds = instances.map((instance) => instance.id)
  const [enablements, teams, rows, grants] = instances.length === 0 ? [[], [], [], []] : await Promise.all([
    prisma.productTeamEnablement.findMany({
      where: {
        organizationId, productSlug: DEEP_CRM_PRODUCT_SLUG, enabled: true,
        teamId: { in: instances.map((instance) => instance.scopeId) },
      },
      select: { teamId: true, metadata: true },
    }),
    prisma.team.findMany({
      where: { id: { in: instances.map((instance) => instance.scopeId) } },
      select: { id: true, name: true, externalOrgId: true, externalTeamId: true,
        systemManaged: true, project: { select: { organization: { select: { externalOrgId: true } } } } },
    }),
    prisma.toolRegistryEntry.findMany({
      where: { organizationId, mcpInstanceId: { in: instanceIds }, status: 'active' },
      select: {
        id: true, toolId: true, description: true, inputSchema: true, outputSchema: true,
        metadata: true, transportConfig: true, mcpInstanceId: true,
      },
    }),
    prisma.toolGrant.findMany({
      where: { agentId: agent.id, roleId: null, tool: { mcpInstanceId: { in: instanceIds } } },
      select: { agentId: true, config: true, state: true, toolId: true },
    }),
  ])
  const liveTeamNames = new Map(await Promise.all(teams.map(async (team) => [team.id, await currentDeepCrmTeamName(
    team, actorContext, readTeamName,
  )] as const)))
  const policy = record(agent.toolPolicy) as Record<string, boolean>

  const sections = instances.flatMap((instance) => {
    const enablement = enablements.find((row) => row.teamId === instance.scopeId)
    const team = teams.find((row) => row.id === instance.scopeId)
    if (!enablement || !team) return []
    const sync = DeepCrmSyncStateSchema.safeParse(enablement.metadata)
    const order = listOrder(instance.discoveredTools)
    const tools = rows.filter((row) => row.mcpInstanceId === instance.id).map((row) => {
      const name = toolNameOf(row)
      const toolClass = deepCrmToolClassFromMetadata(row.metadata)
      const fingerprint = fingerprintMcpToolDescriptor({
        annotations: mcpToolDescriptorAnnotationsFromMetadata(row.metadata),
        description: row.description,
        inputSchema: row.inputSchema,
        name,
        outputSchema: row.outputSchema,
      })
      const rowGrants = grants.filter((grant) => grant.toolId === row.id)
      const enabled = isMcpRegistryRowExposed(
        policy, row.id, { scopeType: 'team', scopeId: instance.scopeId },
        inScope(agentKind, instance.scopeId), row.metadata, rowGrants, agent.id, fingerprint,
      )
      const stale = toolClass.access === 'explicit' && !enabled && rowGrants.some((grant) =>
        grant.state === 'allowed' && !isCurrentAllowedMcpToolGrant(grant, fingerprint))
      return {
        group: toolClass.group ?? OTHER_GROUP,
        position: order.get(name) ?? Number.MAX_SAFE_INTEGER,
        name,
        value: {
          registryEntryId: row.id,
          name,
          exposedName: exposedNameFor(name),
          description: summarise(row.description),
          access: toolClass.access as DeepCrmToolAccess,
          enabled,
          stale,
        },
      }
    })

    const count = (list: Array<{ enabled: boolean }>) => list.filter((tool) => tool.enabled).length
    const all = tools.map((entry) => entry.value)
    return [{
      teamId: team.id,
      teamName: liveTeamNames.get(team.id) ?? null,
      instanceId: instance.id,
      lastSyncedAt: sync.success ? sync.data.sync.lastSyncedAt : null,
      counts: {
        tools: all.length,
        enabled: count(all),
        explicit: all.filter((tool) => tool.access === 'explicit').length,
      },
      groups: byGroup(tools).map((group) => ({
        id: group.id,
        label: group.label,
        order: group.order,
        counts: { tools: group.values.length, enabled: count(group.values) },
        tools: group.values,
      })),
    }]
  }).sort((a, b) => (a.teamName ?? '').localeCompare(b.teamName ?? ''))

  return DeepCrmAgentToolsResponseSchema.parse({
    agentId: agent.id,
    agentKind,
    viewerCanGrant: isAdminActor(actorContext),
    viewerCanEdit,
    teams: sections,
  })
}

/**
 * `GET /api/integrations/products/deep-crm/tool-groups` — what the session
 * team's DeepCRM offers agents, by DeepCRM's group, for the app page's About
 * tab: the same rows, order and grouping the Access tab reads, with no agent
 * and so no verdicts. Counts and DeepCRM's own group labels only. `team` is
 * null outside a team context, for a team the caller cannot see, and for a
 * team whose DeepCRM tools have not been read.
 */
export const loadDeepCrmToolGroups = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  teamId: string | null,
  readTeamName: typeof readUoaTeamName = readUoaTeamName,
): Promise<DeepCrmToolGroupsResponse> => {
  const organizationId = actorContext.tenant.organizationId
  if (!teamId || !(await visibleCommsTeamIds(prisma, actorContext)).includes(teamId)) {
    return DeepCrmToolGroupsResponseSchema.parse({ team: null })
  }
  const [instance, enablement, team] = await Promise.all([
    prisma.mcpServerInstance.findFirst({
      where: {
        organizationId,
        scopeType: 'team',
        scopeId: teamId,
        catalogEntry: {
          name: DEEP_CRM_PRODUCT_SLUG,
          organizationId: null,
          visibility: 'public',
          integratedProducts: { some: { slug: DEEP_CRM_PRODUCT_SLUG } },
        },
      },
      select: { id: true, discoveredTools: true },
    }),
    prisma.productTeamEnablement.findFirst({
      where: { organizationId, teamId, productSlug: DEEP_CRM_PRODUCT_SLUG, enabled: true },
      select: { metadata: true },
    }),
    prisma.team.findFirst({ where: { id: teamId, project: { organizationId } }, select: {
      id: true, name: true, externalOrgId: true, externalTeamId: true, systemManaged: true,
      project: { select: { organization: { select: { externalOrgId: true } } } },
    } }),
  ])
  if (!instance || !enablement || !team) return DeepCrmToolGroupsResponseSchema.parse({ team: null })
  const rows = await prisma.toolRegistryEntry.findMany({
    where: { organizationId, mcpInstanceId: instance.id, status: 'active' },
    select: { toolId: true, metadata: true, transportConfig: true },
  })
  const order = listOrder(instance.discoveredTools)
  const entries = rows.map((row) => {
    const name = toolNameOf(row)
    const toolClass = deepCrmToolClassFromMetadata(row.metadata)
    return {
      group: toolClass.group ?? OTHER_GROUP,
      position: order.get(name) ?? Number.MAX_SAFE_INTEGER,
      name,
      value: { explicit: toolClass.access === 'explicit' },
    }
  })
  const sync = DeepCrmSyncStateSchema.safeParse(enablement.metadata)
  const teamName = await currentDeepCrmTeamName(team, actorContext, readTeamName)
  const explicitCount = (list: Array<{ explicit: boolean }>) => list.filter((tool) => tool.explicit).length
  return DeepCrmToolGroupsResponseSchema.parse({
    team: {
      teamId: team.id,
      teamName,
      lastSyncedAt: sync.success ? sync.data.sync.lastSyncedAt : null,
      counts: { tools: entries.length, explicit: explicitCount(entries.map((entry) => entry.value)) },
      groups: byGroup(entries).map((group) => ({
        id: group.id,
        label: group.label,
        order: group.order,
        counts: { tools: group.values.length, explicit: explicitCount(group.values) },
      })),
    },
  })
}
