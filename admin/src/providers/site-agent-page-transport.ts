import type { SiteAgentPage } from '@nessie/schemas'
import type { SiteAgentHostResourceReference, SiteAgentHostResourceResult, PageToolDescriptor, SiteAgentResult } from '@nessie/site-agent-browser'

/** UI consumer contract; both the local fixture and the authenticated embed use the same controller. */
export type SiteAgentPageTransport = {
  resources?: {
    resolve: (reference: SiteAgentHostResourceReference, signal: AbortSignal) => Promise<SiteAgentHostResourceResult>
  }
  chat?: { acquirePage: (signal: AbortSignal) => Promise<() => void>
    subscribeRevocation: (listener: () => void) => () => void }
  descriptors: PageToolDescriptor[]
  inspect: (signal?: AbortSignal) => Promise<SiteAgentResult>
  execute: (name: string, args: unknown, signal?: AbortSignal) => Promise<SiteAgentResult>
  getPage: () => Pick<SiteAgentPage, 'instanceId' | 'epoch' | 'routeTemplate' | 'title'>
  /** A hosted page may offer a reply locale beyond the supported UI translations. */
  getLanguage?: () => string
  subscribeEpoch: (listener: () => void) => () => void
  isVisible: () => boolean
  subscribeVisibility: (listener: (visible: boolean) => void) => () => void
  dispose: () => void
  invalidate?: () => void
}
