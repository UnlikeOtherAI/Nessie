import type { PageTools } from './page-tools.js'

type WebMcpTool = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint: boolean; untrustedContentHint: boolean; consequentialHint: boolean }
  execute: (input: unknown) => Promise<unknown>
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
      await context.registerTool({ ...descriptor,
        execute: (input) => tools.execute(descriptor.name, input, owner.signal),
      }, { signal: owner.signal })
    }
  } catch (error) {
    owner.abort()
    throw error
  }
  return () => owner.abort()
}
