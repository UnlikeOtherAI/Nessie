import { loadSiteAgentHost, type SiteAgentHostHandle } from './host.js'

declare global {
  interface Window {
    NessieSiteAgent?: SiteAgentHostHandle
  }
}

const script = document.currentScript
if (script instanceof HTMLScriptElement && !window.NessieSiteAgent) {
  const installationId = script.dataset.installation
  const mount = script.dataset.mount ? document.getElementById(script.dataset.mount) : undefined
  if (installationId && (!script.dataset.mount || mount)) {
    window.NessieSiteAgent = loadSiteAgentHost({ installationId, apiOrigin: new URL(script.src).origin,
      ...(mount ? { mount } : {}), launcher: script.dataset.launcher !== 'false' && !mount,
    })
  }
}
