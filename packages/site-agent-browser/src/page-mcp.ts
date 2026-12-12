import { SITE_PAGE_MCP_PROTOCOL, WEB_PAGE_TOOL_DESCRIPTORS, type WebPageToolName } from './page-tool-descriptors.js'
import type { PageTools } from './page-tools.js'

/** One closed bridge for native WebMCP and a server driving an authenticated hosted browser. */
export const createSitePageMcp = (input: {
  installationId: string; origin: string; tools: Pick<PageTools, 'execute'>; lifetime: AbortSignal; available: () => boolean
}) => ({
  describe: () => input.available() && !input.lifetime.aborted ? {
    protocol: SITE_PAGE_MCP_PROTOCOL, installationId: input.installationId, origin: input.origin,
    tools: structuredClone(WEB_PAGE_TOOL_DESCRIPTORS),
  } : null,
  call: async (name: WebPageToolName, args: unknown, signal?: AbortSignal) => {
    if (!input.available() || input.lifetime.aborted) return { status: 'failed', error: 'unavailable' }
    if (signal?.aborted) return { status: 'failed', error: 'cancelled' }
    if (!WEB_PAGE_TOOL_DESCRIPTORS.some((tool) => tool.name === name)) {
      return { status: 'unsupported', error: 'unsupported_tool' }
    }
    return input.tools.execute(name, args,
      AbortSignal.any([input.lifetime, AbortSignal.timeout(8_000), ...(signal ? [signal] : [])]))
  },
})
export type SitePageMcp = ReturnType<typeof createSitePageMcp>
