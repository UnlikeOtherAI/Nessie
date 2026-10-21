import { notifySiteAgentCapabilities } from './capability-registry.js'

export type SiteAgentEditableControl = {
  format: 'text' | 'markdown'
  fill: (value: string, options: { signal?: AbortSignal }) => boolean | Promise<boolean>
}
const controls = new WeakMap<HTMLElement, SiteAgentEditableControl>()

/** Opt an existing editor into page_fill through its ordinary edit owner; current draft text stays private. */
export const registerSiteAgentControl = (element: HTMLElement, control: SiteAgentEditableControl): (() => void) => {
  controls.set(element, control)
  notifySiteAgentCapabilities(element.ownerDocument)
  return () => {
    if (controls.get(element) !== control) return
    controls.delete(element); notifySiteAgentCapabilities(element.ownerDocument)
  }
}

export const siteAgentEditableControl = (element: Element): SiteAgentEditableControl | undefined =>
  controls.get(element as HTMLElement)
