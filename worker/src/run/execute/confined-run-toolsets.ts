import type { McpToolset } from '../mcp-toolset.js'
import type { ExecutorToolset } from '../executor-toolset.js'
import { executorToolTimeouts } from '../executor-command-timing.js'
import { summarizeToolInput } from '../tool-util.js'

/** A confined run never builds or discovers foreign capabilities; direct dispatch also refuses. */
export const confinedRunToolsets = (refusal: string): { mcpToolset: McpToolset; executorToolset: ExecutorToolset } => {
  const refused = async (_name: string, args: Record<string, unknown>) => ({
    inputSummary: summarizeToolInput(args), output: refusal, success: false,
  })
  return { mcpToolset: {
    dispatch: refused, entries: [], managedResearchToolNames: new Set(), timeoutErrorFor: () => null,
  }, executorToolset: {
    codingSessions: null, descriptors: [], dispatch: refused, handledNames: new Set(), machines: [],
    mcpCatalog: async () => ({ failure: { inputSummary: '', output: refusal, success: false } }),
    finishCatalogRead: async () => undefined, ...executorToolTimeouts(() => undefined),
  } }
}
