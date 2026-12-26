import { agentRealtimeScopes, channelInTeamWhere, projectInTeamWhere } from '@nessie/db'
import {
  fingerprintMcpToolDescriptor,
  isCurrentAllowedMcpToolGrant,
  listInstancesVisibleToUser,
  mcpRoleFromRoles,
  resolveMcpUserAccess,
  mcpToolDescriptorAnnotationsFromMetadata,
  setAgentExplicitToolAccess,
  setAgentExplicitToolAccessEntries,
  setDeepWaterAgentAccess,
} from '@nessie/mcp-manage'
import { agentHoldsExplicitBuiltin, CAPABILITY_GRANT_DEFINITIONS } from '@nessie/runtime'
import { AGENT_TOOL_POLICY_BATCH_LIMIT, parseAgentId } from '@nessie/schemas'
import {
  AgentToolPolicyError,
  listAgentToolPolicyTargets,
  registryEntryRequiresExplicitPolicy,
} from '@nessie/team-admin'
import { z } from 'zod'

import { describeDeepCrmAccess, isDeepCrmCatalogEntry } from './agent-access-deepcrm.js'

import { emitWorkerAuditEvent } from '../execute/policy.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { requireOrganizationAdminMember, resolveActingMember, resolveLiveActingMember,
  type ActingMember } from './access.js'

/**
 * One registry id, or several at once — "give it the whole Records group" is
 * one call through the batch writer the owner's group switch uses, all or
 * nothing (docs/plans/2026-09-28-deepcrm-agent-tools/grants-and-picker.md →
 * "The Designer's verbs").
 */
const AgentToolAccessSetInputSchema = z.object({
  agentId: z.string().uuid(),
  enabled: z.boolean(),
  toolRegistryEntryId: z.string().uuid().optional(),
  toolRegistryEntryIds: z.array(z.string().uuid()).min(1).max(AGENT_TOOL_POLICY_BATCH_LIMIT)
    .refine((ids) => new Set(ids).size === ids.length, 'toolRegistryEntryIds must be distinct.')
    .optional(),
}).refine(
  (args) => (args.toolRegistryEntryId === undefined) !== (args.toolRegistryEntryIds === undefined),
  'Name exactly one of toolRegistryEntryId or toolRegistryEntryIds.',
)

const AgentDeepWaterAccessSetInputSchema = z.object({
  agentId: z.string().uuid(),
  enabled: z.boolean(),
  teamId: z.string().uuid(),
})

const visibleMcpInstanceIds = async (
  context: BuiltinToolRuntimeContext,
  member: ActingMember,
): Promise<Set<string>> => {
  const organization = await context.prisma.organization.findUnique({
    where: { id: member.organizationId }, select: { externalOrgId: true },
  })
  if (!organization) return new Set()
  // Bound membership was admitted live; only genuine local mode reads local team membership.
  if (organization.externalOrgId === null && !await context.prisma.teamMember.findFirst({
    where: { teamId: member.teamId, userId: member.userId,
      team: { project: { organizationId: member.organizationId } } }, select: { teamId: true },
  })) return new Set()
  const [access, projects, channels] = await Promise.all([
    resolveMcpUserAccess(context.prisma, member.organizationId, member.userId,
      member.teamId, mcpRoleFromRoles([member.role]), member.actorContext),
    context.prisma.projectMember.findMany({ where: { userId: member.userId,
      project: { organizationId: member.organizationId, ...projectInTeamWhere(member.teamId, member.userId) } },
    select: { projectId: true } }),
    context.prisma.channelMember.findMany({ where: { userId: member.userId,
      channel: { organizationId: member.organizationId, ...channelInTeamWhere(member.teamId, member.userId) } },
    select: { channelId: true } }),
  ])
  // Managing a selected team's connectors does not grant another person's private connection.
  const projectIds = new Set(projects.map(project => project.projectId))
  const channelIds = new Set(channels.map(channel => channel.channelId))
  const instances = await listInstancesVisibleToUser(
    context.prisma,
    member.organizationId,
    member.userId,
    { ...access, projectIds: access.projectIds.filter(id => projectIds.has(id)),
      channelIds: access.channelIds.filter(id => channelIds.has(id)) },
  )
  return new Set(instances.map((instance) => instance.id))
}

const readToolPolicyTarget = async (
  context: BuiltinToolRuntimeContext,
  member: Awaited<ReturnType<typeof resolveActingMember>>,
  agentId: string,
) => {
  const target = (await listAgentToolPolicyTargets(
    context.prisma,
    member.organizationId,
    member.userId,
    member.teamId,
  )).find((candidate) => candidate.id === agentId)
  if (!target) {
    throw new Error('Agent not found, or you cannot inspect its protected access.')
  }
  return target
}

const publishAgentUpdated = async (
  context: BuiltinToolRuntimeContext,
  agentId: string,
): Promise<void> => {
  const parsedAgentId = parseAgentId(agentId)
  await context.realtimeTransport.publishWs(
    await agentRealtimeScopes(context.prisma, { agentId, organizationId: context.channel.organizationId }),
    { event: 'agent.updated', data: { agentId: parsedAgentId } },
  )
}

export const runAgentToolAccessSetTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AgentToolAccessSetInputSchema.parse(input)
  const member = await resolveLiveActingMember(context)
  requireOrganizationAdminMember(member, 'change protected agent tool access')
  const ids = args.toolRegistryEntryIds ?? (args.toolRegistryEntryId ? [args.toolRegistryEntryId] : [])

  const requested = await context.prisma.toolRegistryEntry.findMany({
    where: {
      id: { in: ids },
      OR: [
        { organizationId: null },
        { organizationId: member.organizationId },
      ],
    },
    select: { mcpInstance: { select: { id: true } }, organizationId: true, source: true },
  })
  if (requested.some((entry) => entry.source === 'executor' && entry.organizationId === member.organizationId)) {
    throw new Error(
      'Executor logical tools are managed from the Executors access controls.',
    )
  }
  const visibleInstances = await visibleMcpInstanceIds(context, member)
  if (requested.some((entry) => entry.mcpInstance && !visibleInstances.has(entry.mcpInstance.id))) {
    throw new Error('This connection is outside your accessible scope.')
  }

  const writer = {
    agentId: args.agentId,
    actorUserId: member.userId,
    actorTeamId: member.teamId,
    enabled: args.enabled,
    organizationId: member.organizationId,
  }
  const target = args.toolRegistryEntryIds
    ? await setAgentExplicitToolAccessEntries(context.prisma, { ...writer, toolRegistryEntryIds: ids })
      .catch((error: unknown) => { throw namedPolicyError(error) })
    : await setAgentExplicitToolAccess(context.prisma, { ...writer, toolRegistryEntryId: ids[0]! })
  await emitWorkerAuditEvent(context.prisma, member.actorContext, {
    action: 'agent.tool_access.updated',
    metadata: {
      enabled: args.enabled,
      ...(args.toolRegistryEntryIds
        ? { toolRegistryEntryIds: ids }
        : { toolRegistryEntryId: ids[0] }),
    },
    outcome: 'success',
    resourceId: args.agentId,
    resourceType: 'agent',
  })
  await publishAgentUpdated(context, args.agentId)

  return {
    inputSummary:
      `agentId=${args.agentId} ${ids.length === 1 ? `tool=${ids[0]}` : `tools=${ids.length}`} `
      + `enabled=${args.enabled}`,
    outputPreview:
      `${args.enabled ? 'Granted' : 'Revoked'} protected tool access for ${target.name}`
      + `${args.toolRegistryEntryIds ? ` (${ids.length} tools)` : ''}.`,
    toolName: 'agent_tool_access_set',
  }
}

/** A batch refusal says which tool refused and why, in the words the model reads. */
const namedPolicyError = (error: unknown): unknown => {
  if (!(error instanceof AgentToolPolicyError)) return error
  const details = error.details && typeof error.details === 'object' && !Array.isArray(error.details)
    ? error.details as Record<string, unknown> : {}
  const named = typeof details.toolRegistryEntryId === 'string'
    ? ` (toolRegistryEntryId=${details.toolRegistryEntryId})` : ''
  return new Error(`${error.code}: ${error.message}${named} Nothing was changed.`)
}

/** The descriptor fingerprint a current grant of an MCP row names. */
const registryFingerprint = (entry: {
  description: string
  handlerKind: string
  inputSchema: unknown
  metadata: unknown
  outputSchema: unknown
  toolId: string
  transportConfig: unknown
}): string | null => {
  const configured = entry.transportConfig && typeof entry.transportConfig === 'object'
    ? (entry.transportConfig as Record<string, unknown>).toolName
    : null
  const name = typeof configured === 'string' ? configured : entry.toolId.split(':').at(-1)
  return entry.handlerKind === 'mcp' && name
    ? fingerprintMcpToolDescriptor({
        annotations: mcpToolDescriptorAnnotationsFromMetadata(entry.metadata),
        description: entry.description,
        inputSchema: entry.inputSchema,
        name,
        outputSchema: entry.outputSchema,
      })
    : null
}

export const runAgentToolAccessInspectTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { agentId } = z.object({ agentId: z.string().uuid() }).parse(input)
  const member = await resolveLiveActingMember(context)
  requireOrganizationAdminMember(member, 'inspect protected agent tool access')
  const agent = await readToolPolicyTarget(context, member, agentId)

  const candidates = await context.prisma.toolRegistryEntry.findMany({
    where: {
      OR: [
        { organizationId: null },
        { organizationId: member.organizationId },
      ],
      enabled: true,
      status: 'active',
    },
    select: {
      description: true,
      handlerKind: true,
      id: true,
      inputSchema: true,
      label: true,
      metadata: true,
      mcpInstance: {
        select: {
          id: true,
          scopeId: true,
          catalogEntry: { select: { name: true, visibility: true, integratedProducts: { select: { slug: true } } } },
        },
      },
      outputSchema: true,
      source: true,
      toolId: true,
      transportConfig: true,
    },
  })
  const visibleInstances = await visibleMcpInstanceIds(context, member)
  const visible = (entry: (typeof candidates)[number]) =>
    !entry.mcpInstance || visibleInstances.has(entry.mcpInstance.id)
  // DeepCRM's rows, standard ones included, are read by team and group below.
  const deepCrmEntries = candidates.filter((entry) => isDeepCrmCatalogEntry(entry.mcpInstance) && visible(entry))
  const entries = candidates.filter(
    (entry) => entry.source !== 'executor'
      && !isDeepCrmCatalogEntry(entry.mcpInstance)
      && registryEntryRequiresExplicitPolicy(entry)
      && visible(entry),
  )
  const grants = await context.prisma.toolGrant.findMany({
    where: {
      agentId,
      roleId: null,
      toolId: {
        in: [...entries, ...deepCrmEntries]
          .filter((entry) => entry.handlerKind === 'mcp')
          .map((entry) => entry.id),
      },
    },
    select: { config: true, state: true, toolId: true },
  })
  const grantedMcp = (entry: (typeof candidates)[number]): boolean => {
    const fingerprint = registryFingerprint(entry)
    return fingerprint !== null && grants.some(
      (grant) => grant.toolId === entry.id && isCurrentAllowedMcpToolGrant(grant, fingerprint),
    )
  }
  const teams = deepCrmEntries.length === 0 ? [] : await context.prisma.team.findMany({
    where: { id: { in: [...new Set(deepCrmEntries.flatMap((entry) => entry.mcpInstance?.scopeId ?? []))] } },
    select: { id: true, name: true },
  })
  const deepCrmSections = describeDeepCrmAccess({
    rows: deepCrmEntries.map((entry) => ({
      id: entry.id,
      label: entry.label,
      metadata: entry.metadata,
      teamName: teams.find((team) => team.id === entry.mcpInstance?.scopeId)?.name ?? 'a team',
    })),
    granted: (id) => {
      const entry = deepCrmEntries.find((candidate) => candidate.id === id)
      return entry ? grantedMcp(entry) : false
    },
    toolPolicy: agent.toolPolicy ?? null,
  })

  return {
    inputSummary: `agentId=${agentId}`,
    outputPreview: [
      `Protected access for ${agent.name}:`,
      ...entries.map((entry) => {
        // The Personal Assistant holds every builtin it is eligible for, so it
        // reads as granted exactly where the worker's gate lets it through.
        const granted = entry.handlerKind === 'builtin'
          ? agentHoldsExplicitBuiltin(agent, entry.toolId)
          : grantedMcp(entry)
        // A capability grant is no tool anybody would recognise by its label,
        // so it says what it lets the agent do.
        const capability = entry.handlerKind === 'builtin'
          ? CAPABILITY_GRANT_DEFINITIONS.find((definition) => definition.id === entry.toolId)
          : undefined
        return `- ${entry.label} | registryId=${entry.id} | ${granted ? 'granted' : 'not granted'}`
          + (capability ? ` | ${capability.description}` : '')
      }),
      ...(deepCrmSections.length > 0
        ? ['', 'DeepCRM tools (explicit ones are granted here; standard ones are switched by the agent\'s '
          + 'tool policy):', ...deepCrmSections]
        : []),
    ].join('\n'),
    toolName: 'agent_tool_access_inspect',
  }
}

export const runAgentDeepWaterAccessSetTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AgentDeepWaterAccessSetInputSchema.parse(input)
  const member = await resolveLiveActingMember(context)
  requireOrganizationAdminMember(member, 'change DeepWater agent access')
  if (args.teamId !== member.teamId) {
    throw new Error('You can only change DeepWater access for the currently selected team.')
  }
  const target = await readToolPolicyTarget(context, member, args.agentId)
  const team = await context.prisma.team.findFirst({
    where: {
      id: args.teamId,
      project: { organizationId: member.organizationId },
    },
    select: { id: true },
  })
  if (!team) throw new Error('Team not found in this organization.')

  await setDeepWaterAgentAccess(context.prisma, {
    ...args,
    organizationId: member.organizationId,
  })
  await emitWorkerAuditEvent(context.prisma, member.actorContext, {
    action: 'agent.tool_access.updated',
    metadata: { enabled: args.enabled, teamId: args.teamId },
    outcome: 'success',
    resourceId: args.agentId,
    resourceType: 'agent',
  })
  await publishAgentUpdated(context, args.agentId)

  return {
    inputSummary:
      `agentId=${args.agentId} teamId=${args.teamId} enabled=${args.enabled}`,
    outputPreview:
      `${args.enabled ? 'Granted' : 'Revoked'} the complete DeepWater bundle for ${target.name}.`,
    toolName: 'agent_deepwater_access_set',
  }
}
