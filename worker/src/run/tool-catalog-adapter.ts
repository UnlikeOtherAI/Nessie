import {
  TOOL_CATEGORIES,
} from '@nessie/schemas'
import {
  ToolCatalog,
  TOOL_CATALOG_NAME,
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
    capabilityBrief: category.description,
    descriptor: { toolName: tool.id, description: tool.description, inputSchema: tool.parameters },
    summary: tool.summary,
  }
})

export const mcpCatalogOperations = (toolset: McpToolset): CatalogOperation[] =>
  toolset.entries.map((entry) => ({
    capabilityId: 'connected-apps',
    capabilityLabel: 'Connected apps',
    capabilityBrief: 'Read and act through connected services available to this requester. '
      + 'Open this guide to see each service and its operations; calls retain their own grants and approvals.',
    descriptor: {
      toolName: entry.exposedName,
      description: entry.description || `Call ${entry.originalToolName} on ${entry.connectorLabel}.`,
      inputSchema: entry.inputSchema,
    },
    summary: `${entry.connectorLabel} (${entry.scopeType} ${entry.scopeId}): `
      + `${entry.description || entry.originalToolName}`,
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
  const guides: CatalogGuide[] = servers.length && (!input.selectedOperationIds
    || input.selectedOperationIds.has('executor_mcp_call')) ? [{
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
  }] : []
  return new ToolCatalog([
  ...builtinCatalogOperations(input.builtins),
  ...mcpCatalogOperations(input.mcpToolset),
  ...executorCatalogOperations(input.executorDescriptors),
].filter((operation) => !input.selectedOperationIds
  || input.selectedOperationIds.has(operation.descriptor.toolName)), undefined, guides)
}

/** A recorded gateway result can be newer than the last iteration checkpoint. */
export const restoreRunCatalog = (catalog: ToolCatalog, resume: LoopResumeState): void => {
  const availability = catalog.snapshot().revision.split(':')[0]
  const matches = (revision: unknown): boolean => typeof revision === 'string'
    && revision.split(':')[0] === availability
  if (matches(resume.activeCatalogRevision)) catalog.restore(resume.activeToolIds ?? [])
  for (const result of Object.values(resume.toolResults)) {
    if (result.toolName !== TOOL_CATALOG_NAME || !result.success) continue
    try {
      const parsed = JSON.parse(result.output) as { activeIds?: unknown; revision?: unknown }
      if (Array.isArray(parsed.activeIds) && matches(parsed.revision)) {
        catalog.restore(parsed.activeIds.filter((id): id is string => typeof id === 'string'))
      }
    } catch { /* List/open results need no activation replay. */ }
  }
}
