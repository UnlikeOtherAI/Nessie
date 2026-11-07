import type { SiteAgentHostHandle } from './host.js'

declare global {
  interface Window { NessieSiteAgent?: SiteAgentHostHandle }
}

/** Publish the same origin-bound page bridge in product and drop-in hosts. Never replace another owner. */
export const publishSiteAgentHost = (document: Document, handle: SiteAgentHostHandle): (() => void) => {
  const view = document.defaultView
  if (!view || view.NessieSiteAgent) return () => undefined
  view.NessieSiteAgent = handle
  return () => { if (view.NessieSiteAgent === handle) view.NessieSiteAgent = undefined }
}
