import { startSiteAgent, type SiteAgentHandle, type SiteAgentSession } from './index.js'

declare global {
  interface Window {
    NessieSiteAgent?: SiteAgentHandle
    /** Customer-owned, same-origin, CSRF-protected session bootstrap. */
    NessieSiteAgentBootstrap?: (applicationId: string) => Promise<SiteAgentSession>
  }
}

const script = document.currentScript
if (script instanceof HTMLScriptElement && !window.NessieSiteAgent) {
  const applicationId = script.dataset.applicationId
  if (applicationId && window.NessieSiteAgentBootstrap) {
    window.NessieSiteAgent = startSiteAgent({
      session: () => window.NessieSiteAgentBootstrap!(applicationId),
    })
  }
}
