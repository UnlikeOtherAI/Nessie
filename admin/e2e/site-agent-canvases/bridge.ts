import { createPageTools, siteAgentHostRoots } from '@nessie/site-agent-browser'
import { createSitePageMcp } from '../../../packages/site-agent-browser/src/page-mcp'

/** The fixture drives the same observed-reference dispatcher as the protected conversation frame. */
export const installCanvasBridge = () => {
  let epoch = crypto.randomUUID()
  const tools = createPageTools({ document, roots: () => siteAgentHostRoots(document), epoch: () => epoch,
    onCapabilitiesChanged: () => { epoch = crypto.randomUUID() }, showHelp: () => false, back: () => undefined })
  const lifetime = new AbortController()
  const mcp = createSitePageMcp({ installationId: 'canvas-fixture', origin: location.origin, tools,
    lifetime: lifetime.signal, available: () => true })
  Object.assign(window, { __siteAgentCanvasTools: { inspect: () => mcp.call('page_inspect', {}),
    execute: mcp.call } })
  window.addEventListener('pagehide', () => { lifetime.abort(); tools.dispose() }, { once: true })
}
