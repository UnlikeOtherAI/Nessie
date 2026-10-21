import type { SiteAgentPage } from '@nessie/schemas'
import type { PageToolDescriptor, SiteAgentResult } from '@nessie/site-agent-browser'

/** UI consumer contract; both the local fixture and the authenticated embed use the same controller. */
export type SiteAgentPageTransport = {
  descriptors: PageToolDescriptor[]
  inspect: (signal?: AbortSignal) => Promise<SiteAgentResult>
  execute: (name: string, args: unknown, signal?: AbortSignal) => Promise<SiteAgentResult>
  getPage: () => Pick<SiteAgentPage, 'instanceId' | 'epoch' | 'routeTemplate' | 'title'>
  subscribeEpoch: (listener: () => void) => () => void
  isVisible: () => boolean
  subscribeVisibility: (listener: (visible: boolean) => void) => () => void
  dispose: () => void
  invalidate?: () => void
}
