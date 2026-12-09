import type { PrismaClient } from '@prisma/client'
import type { ToolCatalog } from '@nessie/runtime'
import { isConnectorGuidePage, recordMcpGuidePageSources, recordMcpLoadedSources } from '../mcp-disclosure.js'
import { computerCatalogArguments } from '../local-program-catalog.js'
import type { AgenticToolResult } from '../tool-types.js'
import { summarizeToolInput } from '../tool-util.js'
import { catalogMissReceipt } from '../work-receipts.js'
import type { RunContext } from './types.js'

type McpEntries = Parameters<typeof recordMcpLoadedSources>[2]

/**
 * A search that matched no granted operation is answered plainly: not
 * granted, so other words will not find it either, and the plan action keeps
 * the agent's own steps. The first such answer in a run also lists what the
 * run does have. The miss is a typed receipt in the work log, so it survives
 * condensation (docs/standards/working-context.md#work-log-and-plan).
 */
const notGranted = (catalog: ToolCatalog, args: Record<string, unknown>, withList: boolean): AgenticToolResult => {
  const scope = typeof args.capabilityId === 'string' ? ` in ${args.capabilityId}` : ''
  const answer = {
    operations: [], matchCount: 0, notGranted: true,
    advice: `No operation granted to this run${scope} matches this search. It is not available here, and `
      + 'other words for it will not find it either, so do not search for it again. To keep track of your own '
      + 'steps, use context_view with action "plan".',
    ...(withList ? { available: JSON.parse(catalog.execute({ action: 'list' }).output) as unknown } : {}),
  }
  const receipt = catalogMissReceipt(args.query)
  return { inputSummary: summarizeToolInput(args), output: JSON.stringify(answer), success: true,
    ...(receipt ? { workReceipts: [receipt] } : {}) }
}

/** One `tool_catalog` call other than a local-program inspection, recording what entered the run. */
export const runCatalogAction = async (input: {
  prisma: PrismaClient
  context: RunContext
  catalog: ToolCatalog
  mcpEntries: McpEntries
  catalogGuideSourceUserId: string | null | undefined
  args: Record<string, unknown>
  /** True once this run has listed its capabilities after a miss. */
  missListed: { value: boolean }
}): Promise<AgenticToolResult> => {
  const { args, context } = input
  const { loaded, matchCount, ...result } = input.catalog.execute(computerCatalogArguments(args))
  if (result.selectionError || (result.success && (args.action === 'search'
    || (args.action === 'open' && isConnectorGuidePage(args.capabilityId))))) {
    await recordMcpGuidePageSources(input.prisma, context.consumedSources,
      input.mcpEntries, result.output, context.channel)
  }
  if (input.catalogGuideSourceUserId && ((result.success && args.action === 'open'
    && args.capabilityId === 'agent-design') || [...(result.selectionError?.matches ?? []),
    ...(result.selectionError?.availableChildren ?? [])].some((entry) => entry.capabilityId === 'agent-design'))) {
    context.consumedSources?.add({ scopeType: 'user', scopeId: input.catalogGuideSourceUserId })
  }
  // What the catalog loaded, a whole group included — not what the model named.
  if (loaded) {
    await recordMcpLoadedSources(input.prisma, context.consumedSources, input.mcpEntries, loaded,
      context.channel)
  }
  if (result.success && args.action === 'search' && matchCount === 0) {
    const listed = input.missListed.value
    input.missListed.value = true
    return notGranted(input.catalog, args, !listed)
  }
  return { inputSummary: summarizeToolInput(args), ...result }
}
