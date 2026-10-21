import type { PageTools } from './page-tools.js'
import { NATIVE_PAGE_TOOL_PREFIX } from './capability-index.js'

type WebMcpTool = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint: boolean; untrustedContentHint: boolean; consequentialHint: boolean }
  execute: (input: unknown, options: { signal: AbortSignal }) => Promise<unknown>
}
type ModelContext = {
  registerTool: (tool: WebMcpTool, options: { signal: AbortSignal }) => Promise<void>
}

/** The October 2026 document-first WebMCP producer API; absence never installs a fake native API. */
export const registerPageWebMcp = async (document: Document, tools: PageTools): Promise<() => void> => {
  const context = (document as Document & { modelContext?: ModelContext }).modelContext
  if (!context?.registerTool) return () => undefined
  const owner = new AbortController()
  try {
    for (const descriptor of tools.descriptors) {
      await context.registerTool({ ...descriptor, name: `${NATIVE_PAGE_TOOL_PREFIX}${descriptor.name}`,
        execute: (input, { signal }) => tools.execute(descriptor.name, input,
          AbortSignal.any([owner.signal, signal])),
      }, { signal: owner.signal })
    }
  } catch (error) {
    owner.abort()
    throw error
  }
  return () => owner.abort()
}
