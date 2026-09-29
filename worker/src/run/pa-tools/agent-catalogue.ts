import { z } from 'zod'
import { deepCrmToolClassFromMetadata } from '@nessie/mcp-manage'
import { DEEP_CRM_PRODUCT_SLUG } from '@nessie/schemas'
import { loadAgentToolCatalog, type AgentToolCatalogEntry, type AgentToolCatalogRestrictedEntry } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import { isDeepCrmCatalogEntry } from './agent-access-deepcrm.js'
import { formatSection } from './tool-output.js'

const AgentToolCatalogInputSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1, 'query cannot be blank — omit it to see the whole catalogue.')
    .optional(),
})

const describeCatalogEntry = (entry: AgentToolCatalogEntry): string =>
  `- ${entry.label} | key=${entry.key} | ${entry.allowMode ? 'off by default, set true to enable' : 'on by default, set false to disable'}`
  + (entry.projectChannelOnly ? ' | works only in the project channels it is bound to' : '')
  + (entry.requiresTodos ? ' | needs to-dos enabled' : '')
  + `\n  ${entry.summary}`

const RESTRICTION_REASONS: Record<AgentToolCatalogRestrictedEntry['restriction'], string> = {
  built_in_specialist_only:
    'reserved for Nessie’s built-in specialists — nobody can give it to a '
    + 'designed agent, through a tool policy',
  explicit_grant:
    'requires an organisation owner: inspect the target, then use the dedicated protected-access control (or the complete DeepWater bundle control)',
  personal_assistant_only:
    'a delegated assistant operation; an ordinary designed agent cannot receive it as a policy key',
  turned_off:
    'switched off for this organisation in the tool registry — no agent can use it until an '
    + 'organisation owner switches it back on (Admin › Tool registry)',
  machine_operation:
    'an operation on a paired computer — an agent gets it with that computer’s access '
    + '(executor_agent_grant_prepare, then the owner’s Allow access), never as a policy key',
  app_tool_inactive:
    'a connected app’s tool that is not active yet (awaiting review or switched off) — an '
    + 'organisation owner activates it in the tool registry before any agent can use it',
}

const describeRestrictedEntry = (entry: AgentToolCatalogRestrictedEntry, heldToolIds?: ReadonlySet<string>): string =>
  `- ${entry.label} (${entry.key}): ${RESTRICTION_REASONS[entry.restriction]}`
  + (heldToolIds?.has(entry.key) ? '; you can call this operation here with the requesting person’s authority' : '')

/**
 * DeepCRM's rows, which the catalogue would otherwise list one by one among
 * the connectors (seventy-five of them), read by team and DeepCRM group with
 * their access classes — so the Designer can propose "Records and Activities
 * on; Compliance off" and say why a merge needs an owner's grant
 * (docs/plans/2026-09-28-deepcrm-agent-tools/grants-and-picker.md → "The
 * Designer's verbs").
 */
const loadDeepCrmCatalogueRows = async (context: BuiltinToolRuntimeContext, organizationId: string) => {
  const rows = await context.prisma.toolRegistryEntry.findMany({
    where: { organizationId, handlerKind: 'mcp', mcpInstance: { catalogEntry: { name: DEEP_CRM_PRODUCT_SLUG } } },
    select: {
      id: true,
      metadata: true,
      mcpInstance: {
        select: {
          scopeId: true,
          catalogEntry: { select: { name: true, visibility: true, integratedProducts: { select: { slug: true } } } },
        },
      },
    },
  })
  const managed = rows.filter((row) => isDeepCrmCatalogEntry(row.mcpInstance))
  const teams = managed.length === 0 ? [] : await context.prisma.team.findMany({
    where: { id: { in: [...new Set(managed.flatMap((row) => row.mcpInstance?.scopeId ?? []))] } },
    select: { id: true, name: true },
  })
  return managed.map((row) => ({
    key: row.id,
    teamName: teams.find((team) => team.id === row.mcpInstance?.scopeId)?.name ?? 'a team',
    toolClass: deepCrmToolClassFromMetadata(row.metadata),
  }))
}

const describeDeepCrmGroups = (rows: Awaited<ReturnType<typeof loadDeepCrmCatalogueRows>>): string[] => {
  type Group = { teamName: string; label: string; order: number; standard: number; explicit: number }
  const groups = new Map<string, Group>()
  for (const row of rows) {
    const group = row.toolClass.group ?? { id: 'other', label: 'Other', order: 999 }
    const key = `${row.teamName}\u0000${group.id}`
    const entry = groups.get(key) ?? { teamName: row.teamName, label: group.label, order: group.order,
      standard: 0, explicit: 0 }
    entry[row.toolClass.access] += 1
    groups.set(key, entry)
  }
  return [...groups.values()]
    .sort((left, right) => left.teamName.localeCompare(right.teamName) || left.order - right.order)
    .map((group) => `- DeepCRM · ${group.teamName} · ${group.label} (${group.standard + group.explicit} tools)`
      + (group.standard > 0 ? ` | ${group.standard} standard: on by default, set false by registry id to disable` : '')
      + (group.explicit > 0
        ? ` | ${group.explicit} explicit: off until an organisation owner grants them (agent_tool_access_set)`
        : ''))
}

export const runAgentToolCatalogTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AgentToolCatalogInputSchema.parse(input)
  // Membership is re-read even for a read-only tool: a deactivated person gets
  // nothing, the same refusal the API makes.
  const member = await resolveActingMember(context)

  const [catalogue, deepCrmRows] = await Promise.all([
    loadAgentToolCatalog(context.prisma, { organizationId: member.organizationId }),
    loadDeepCrmCatalogueRows(context, member.organizationId),
  ])
  const deepCrmKeys = new Set(deepCrmRows.map((row) => row.key))

  const needle = args.query?.toLowerCase()
  const matches = <T extends AgentToolCatalogEntry>(entries: T[]): T[] =>
    needle
      ? entries.filter((entry) =>
        entry.label.toLowerCase().includes(needle)
        || entry.key.toLowerCase().includes(needle))
      : entries

  const togglable = matches(catalogue.togglable).filter((entry) => !deepCrmKeys.has(entry.key))
  const restricted = matches(catalogue.restricted).filter((entry) => !deepCrmKeys.has(entry.key))
  const deepCrmShown = new Set([...matches(catalogue.togglable), ...matches(catalogue.restricted)]
    .flatMap((entry) => deepCrmKeys.has(entry.key) ? [entry.key] : []))
  const deepCrmGroups = describeDeepCrmGroups(deepCrmRows.filter((row) => deepCrmShown.has(row.key)))

  const groups = new Map<string, AgentToolCatalogEntry[]>()
  for (const entry of togglable) {
    groups.set(entry.group, [...(groups.get(entry.group) ?? []), entry])
  }

  const sections = [...groups.entries()].map(([group, entries]) =>
    formatSection(group, entries.map(describeCatalogEntry)))

  return {
    inputSummary: needle ? `query="${args.query}"` : 'all',
    outputPreview: [
      `${togglable.length} ordinary tool controls and ${restricted.length} `
      + 'special-access or unavailable tools are listed below.',
      ...sections,
      formatSection('DeepCRM (by team and group; each tool is DeepCRM\'s own)', deepCrmGroups),
      formatSection('Special access and unavailable tools', restricted.map((entry) => describeRestrictedEntry(entry, context.resolvedBuiltinToolIds))),
      catalogue.connectorCount === 0
        ? 'No active connected-app tools are listed in this organisation.'
        : '',
    ].filter(Boolean).join('\n\n'),
    toolName: 'agent_tool_catalog',
  }
}
