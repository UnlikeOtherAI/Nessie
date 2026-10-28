import { loadSiteAgentHost, type SiteAgentHostHandle } from './host.js'

declare global {
  interface Window {
    NessieSiteAgent?: SiteAgentHostHandle
  }
}

const script = document.currentScript
if (script instanceof HTMLScriptElement && !window.NessieSiteAgent) {
  const installationId = script.dataset.installation
  const apiOrigin = new URL(script.src).origin
  const sessionEndpoint = script.dataset.sessionEndpoint
  const assistantName = script.dataset.assistantName
  const mountId = script.dataset.mount
  const launcher = script.dataset.launcher !== 'false'
  // Async scripts in <head> can finish before body exists. Capture currentScript now; resolve markup only when ready.
  const start = () => {
    if (!installationId || window.NessieSiteAgent) return
    const mount = mountId ? document.getElementById(mountId) : undefined
    if (mountId && !mount) return
    window.NessieSiteAgent = loadSiteAgentHost({ installationId, apiOrigin,
      ...(mount ? { mount } : {}),
      ...(sessionEndpoint ? { sessionEndpoint } : {}),
      ...(assistantName !== undefined ? { assistantName } : {}), launcher: launcher && !mount })
  }
  if (document.readyState === 'loading' || !document.body) document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
}
