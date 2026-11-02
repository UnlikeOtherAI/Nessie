import { loadSiteAgentHost, type SiteAgentHostHandle } from './host.js'

declare global {
  interface Window {
    NessieSiteAgent?: SiteAgentHostHandle
  }
}

const script = document.currentScript
if (script instanceof HTMLScriptElement && script.isConnected && !window.NessieSiteAgent) {
  const installationId = script.dataset.installation
  const apiOrigin = new URL(script.src).origin
  const sessionEndpoint = script.dataset.sessionEndpoint
  const assistantName = script.dataset.assistantName
  const mountId = script.dataset.mount
  const launcher = script.dataset.launcher !== 'false'
  // Async scripts in <head> can finish before body exists. Capture currentScript now; resolve markup only when ready.
  const start = () => {
    if (!script.isConnected || !installationId || window.NessieSiteAgent) return
    const mount = mountId ? document.getElementById(mountId) : undefined
    if (mountId && !mount) return
    const handle = loadSiteAgentHost({ installationId, apiOrigin,
      ...(mount ? { mount, open: script.dataset.open !== 'false' } : {}),
      ...(script.dataset.presentation === 'product' ? { presentation: 'product' as const } : {}),
      onOpen: () => script.dispatchEvent(new Event('site-agent-open')),
      onDismiss: () => script.dispatchEvent(new Event('site-agent-dismiss')),
      onResourceOpened: () => script.dispatchEvent(new Event('site-agent-resource-opened')),
      onSessionChanged: () => {
        handle.dispose(); script.dispatchEvent(new Event('site-agent-session-changed'))
      },
      ...(sessionEndpoint ? { sessionEndpoint } : {}),
      ...(assistantName !== undefined ? { assistantName } : {}), launcher: launcher && !mount })
    const dispose = handle.dispose
    const owner = new MutationObserver(() => { if (!script.isConnected) handle.dispose() })
    handle.dispose = () => {
      owner.disconnect(); dispose()
      if (window.NessieSiteAgent === handle) window.NessieSiteAgent = undefined
    }
    window.NessieSiteAgent = handle
    owner.observe(document.documentElement, { childList: true, subtree: true })
  }
  if (document.readyState === 'loading' || !document.body) document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
}
