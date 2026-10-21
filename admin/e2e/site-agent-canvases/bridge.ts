import { createPageTools } from '@nessie/site-agent-browser'

/** The fixture drives the same observed-reference dispatcher as the protected conversation frame. */
export const installCanvasBridge = () => {
  let epoch = crypto.randomUUID()
  const tools = createPageTools({ document, roots: () => [document.body], epoch: () => epoch,
    onCapabilitiesChanged: () => { epoch = crypto.randomUUID() }, showHelp: () => false, back: () => undefined })
  Object.assign(window, { __siteAgentCanvasTools: tools })
  window.addEventListener('pagehide', () => tools.dispose(), { once: true })
}
