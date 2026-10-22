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
  const mountId = script.dataset.mount
  const launcher = script.dataset.launcher !== 'false'
  // Async scripts in <head> can finish before body exists. Capture currentScript now; resolve markup only when ready.
  const start = () => {
    if (!installationId || window.NessieSiteAgent) return
    const mount = mountId ? document.getElementById(mountId) : undefined
    if (mountId && !mount) return
    window.NessieSiteAgent = loadSiteAgentHost({ installationId, apiOrigin,
      ...(mount ? { mount } : {}),
      ...(sessionEndpoint ? { sessionHandoff: async () => {
        const endpoint = new URL(sessionEndpoint, document.location.href)
        if (endpoint.origin !== document.location.origin) throw new Error('invalid_session_endpoint')
        const response = await fetch(endpoint, { method: 'POST', credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ installationId, hostOrigin: document.location.origin }) })
        if (!response.ok) throw new Error('session_unavailable')
        const body: unknown = await response.json()
        if (!body || typeof body !== 'object' || !('token' in body) || typeof body.token !== 'string') {
          throw new Error('session_unavailable')
        }
        return body.token
      } } : {}), launcher: launcher && !mount })
  }
  if (document.readyState === 'loading' || !document.body) document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
}
