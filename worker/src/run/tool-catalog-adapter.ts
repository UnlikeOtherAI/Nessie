import {
  TOOL_CATEGORIES,
} from '@nessie/schemas'
import {
  ToolCatalog,
  type BuiltinToolDefinition,
  type CatalogGuide,
  type CatalogOperation,
  type ToolSchemaDescriptor,
} from '@nessie/runtime'
import type { McpToolset } from './mcp-toolset.js'
import type { LoopResumeState } from './loop-resume.js'

const categories = new Map(TOOL_CATEGORIES.map((category) => [category.id, category]))

/** Derive catalog membership from the same definitions used by dispatch. */
export const builtinCatalogOperations = (
  definitions: readonly BuiltinToolDefinition[],
): CatalogOperation[] => definitions.map((tool) => {
  const category = categories.get(tool.category)
  if (!category) throw new Error(`Unknown capability for ${tool.id}: ${tool.category}`)
  return {
    capabilityId: category.id,
    capabilityLabel: category.label,
    capabilityBrief: category.discoveryBrief,
    descriptor: { toolName: tool.id, description: tool.description, inputSchema: tool.parameters },
    summary: tool.summary,
  }
})

export const mcpCatalogOperations = (toolset: McpToolset): CatalogOperation[] =>
  toolset.entries.map((entry) => ({
    capabilityId: 'connected-apps',
    capabilityLabel: 'Connected apps',
    capabilityBrief: 'Search, read, create or update information in connected services this requester can reach. '
      + 'Open the service index, then its group to inspect operations; connection and operation grants differ.',
    descriptor: {
      toolName: entry.exposedName,
      description: entry.description || `Call ${entry.originalToolName} on ${entry.connectorLabel}.`,
      inputSchema: entry.inputSchema,
    },
    summary: `${entry.connectorLabel} (${entry.scopeType} ${entry.scopeId}): `
      + `${entry.description || entry.originalToolName}`,
    groupId: entry.instanceId,
    groupLabel: `${entry.connectorLabel} (${entry.scopeType} ${entry.scopeId})`,
  }))

export const executorCatalogOperations = (
  descriptors: readonly ToolSchemaDescriptor[],
): CatalogOperation[] => descriptors.filter((descriptor) =>
  descriptor.toolName !== 'executor_mcp_tools' && descriptor.toolName !== 'executor_mcp_call',
).map((descriptor) => ({
  capabilityId: 'local-computers',
  capabilityLabel: 'Local computers',
  capabilityBrief: 'Use paired computers, their approved programs, terminals, coding sessions, and browsers.',
  descriptor,
  summary: descriptor.description,
}))

export const createRunToolCatalog = (input: {
  builtins: readonly BuiltinToolDefinition[]
  mcpToolset: McpToolset
  executorDescriptors: readonly ToolSchemaDescriptor[]
  additionalGuides?: readonly CatalogGuide[]
  selectedOperationIds?: ReadonlySet<string> | null
}): ToolCatalog => {
  const localCall = input.executorDescriptors.find((descriptor) =>
    descriptor.toolName === 'executor_mcp_call')
  const properties = localCall?.inputSchema.properties as {
    server?: { enum?: unknown }; executorId?: { enum?: unknown }
  } | undefined
  const servers = Array.isArray(properties?.server?.enum)
    ? properties.server.enum.filter((item): item is string => typeof item === 'string') : []
  const computers = Array.isArray(properties?.executorId?.enum)
    ? properties.executorId.enum.filter((item): item is string => typeof item === 'string') : []
  const builtinCapabilities = new Set(input.builtins.map((tool) => tool.category))
  const guides: CatalogGuide[] = TOOL_CATEGORIES.filter((category) =>
    builtinCapabilities.has(category.id)).map((category) => ({
    capabilityId: category.id,
    capabilityLabel: category.label,
    capabilityBrief: category.discoveryBrief,
    entries: [{ id: `guide:${category.id}`, summary: `How to use ${category.label}`,
      guide: category.operatingGuide.join('\n') }],
  }))
  if (servers.length && (!input.selectedOperationIds
    || input.selectedOperationIds.has('executor_mcp_call'))) guides.push({
    capabilityId: 'local-computers',
    capabilityLabel: 'Local computers',
    capabilityBrief: 'Use paired computers, their approved programs, terminals, coding sessions, and browsers. '
      + 'Open this capability with a reviewed server to inspect its program operations.',
    entries: [
      ...computers.map((executorId) => ({ id: `computer:${executorId}`,
        summary: `Paired computer ${executorId}`,
        guide: 'Supply this executorId when inspecting a program on this computer.',
      })),
      ...servers.map((server) => ({ id: `program:${server}`, summary: server,
        guide: `Open local-computers with server=${JSON.stringify(server)} to inspect that program. `
          + 'If several computers are available, provide its executorId too. '
          + 'Loading a program operation does not grant access to the computer.',
      })),
    ],
  })
  guides.push(...(input.additionalGuides ?? []))
  return new ToolCatalog([
  ...builtinCatalogOperations(input.builtins),
  ...mcpCatalogOperations(input.mcpToolset),
  ...executorCatalogOperations(input.executorDescriptors),
].filter((operation) => !input.selectedOperationIds
  || input.selectedOperationIds.has(operation.descriptor.toolName)), undefined, guides)
}

/** Checkpoints capture the catalog and recorded calls in one durable state write. */
export const restoreRunCatalog = (catalog: ToolCatalog, resume: LoopResumeState): void => {
  const availability = catalog.snapshot().revision.split(':')[0]
  if (resume.activeCatalogRevision?.split(':')[0] === availability) {
    catalog.restore(resume.activeToolIds ?? [])
  }
}
