import { loadAgentToolCatalogForActor } from '@nessie/mcp-manage'
import { z } from 'zod'
import {
  deepCrmCatalogueGroupLines,
  isDeepCrmCatalogueEntry,
  type AgentToolCatalogEntry,
  type AgentToolCatalogRestrictedEntry,
} from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveLiveActingMember } from './access.js'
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
  + (['ticket_checklist_read', 'ticket_checklist_apply', 'ticket_checklist_step_update'].includes(entry.key)
    ? ' | Checklist also follows the existing ticket grants at their read/write level' : '')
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

export const runAgentToolCatalogTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AgentToolCatalogInputSchema.parse(input)
  // Membership is re-read even for a read-only tool: a deactivated person gets
  // nothing, the same refusal the API makes.
  const member = await resolveLiveActingMember(context)

  // DeepCRM's rows are read by team and DeepCRM group with their access
  // classes, as the Agent Designer's catalogue block reads them
  // (`deepCrmCatalogueGroupLines`), never one by one among the connectors.
  const catalogue = await loadAgentToolCatalogForActor(context.prisma, member.actorContext)

  const needle = args.query?.toLowerCase()
  const matches = <T extends AgentToolCatalogEntry>(entries: T[]): T[] =>
    needle
      ? entries.filter((entry) =>
        entry.label.toLowerCase().includes(needle)
        || entry.key.toLowerCase().includes(needle))
      : entries

  const togglable = matches(catalogue.togglable).filter((entry) => !isDeepCrmCatalogueEntry(entry))
  const restricted = matches(catalogue.restricted).filter((entry) => !isDeepCrmCatalogueEntry(entry))
  const deepCrmGroups = deepCrmCatalogueGroupLines([...matches(catalogue.togglable), ...matches(catalogue.restricted)])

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
