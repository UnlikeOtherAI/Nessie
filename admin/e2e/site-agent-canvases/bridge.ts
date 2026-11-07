import { createPageTools, registerPageWebMcp, siteAgentHostRoots } from '@nessie/site-agent-browser'
import { NATIVE_PAGE_TOOL_PREFIX } from '../../../packages/site-agent-browser/src/capability-index'
import { createSitePageMcp } from '../../../packages/site-agent-browser/src/page-mcp'

/** The fixture drives the same observed-reference dispatcher as the protected conversation frame. */
export const installCanvasBridge = () => {
  let epoch = crypto.randomUUID()
  const tools = createPageTools({ document, roots: () => siteAgentHostRoots(document), epoch: () => epoch,
    onCapabilitiesChanged: () => { epoch = crypto.randomUUID() }, showHelp: () => false, back: () => undefined })
  const lifetime = new AbortController()
  const mcp = createSitePageMcp({ installationId: 'canvas-fixture', origin: location.origin, tools,
    lifetime: lifetime.signal, available: () => true })
  const native = (document as Document & { modelContext?: {
    getTools: () => Promise<{ name: string }[]>
    executeTool: (tool: { name: string }, input: unknown, options: { signal: AbortSignal }) => Promise<string>
  } }).modelContext
  const nativeOnly = new URLSearchParams(location.search).has('native')
  const registration = registerPageWebMcp(document, tools, () => siteAgentHostRoots(document))
  const execute: typeof mcp.call = async (name, args, signal) => {
    if (!nativeOnly) return mcp.call(name, args, signal)
    if (!native?.getTools) throw new Error('Native WebMCP is required; no substitute API is installed')
    await registration
    const tool = (await native.getTools()).find(tool => tool.name === `${NATIVE_PAGE_TOOL_PREFIX}${name}`)
    if (!tool) throw new Error(`Native tool missing: ${name}`)
    return JSON.parse(await native.executeTool(tool, args, { signal: signal ?? lifetime.signal }))
  }
  Object.assign(window, { __siteAgentCanvasTools: { inspect: () => execute('page_inspect', {}), execute } })
  window.addEventListener('pagehide', () => {
    lifetime.abort(); tools.dispose(); void registration.then(dispose => dispose())
  }, { once: true })
}
