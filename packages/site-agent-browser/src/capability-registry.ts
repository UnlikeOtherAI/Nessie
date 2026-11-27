export const SITE_AGENT_CAPABILITIES_CHANGED = 'nessie:capabilities-changed'
export type SiteAgentCapabilityDefinition = {
  name: string; description: string; inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint: boolean; untrustedContentHint: boolean; consequentialHint: boolean }
  /**
   * Written content that reads nothing from the page. A read-only function so
   * marked keeps its observed reference while the page redraws; navigation, a
   * change to the registered functions and its owner leaving still retire it.
   */
  pageIndependent?: boolean
  execute: (input: Record<string, unknown>, options: { signal: AbortSignal }) => unknown | Promise<unknown>
}
export type RegisteredSiteAgentCapabilities = {
  id: string; root: HTMLElement; definitions: readonly SiteAgentCapabilityDefinition[]; signal: AbortSignal
}
const registrations = new WeakMap<Document, Set<RegisteredSiteAgentCapabilities>>()

export const notifySiteAgentCapabilities = (document: Document): void => {
  document.dispatchEvent(new Event(SITE_AGENT_CAPABILITIES_CHANGED))
}

/** Explicit UI-owner adapters. No globals, API interception, identity material, or durable storage. */
export const registerSiteAgentCapabilities = (
  rootElement: HTMLElement, definitions: readonly SiteAgentCapabilityDefinition[],
): (() => void) => {
  const document = rootElement.ownerDocument
  const controller = new AbortController()
  const registration = { id: crypto.randomUUID(), root: rootElement, definitions, signal: controller.signal }
  const owned = registrations.get(document) ?? new Set<RegisteredSiteAgentCapabilities>()
  registrations.set(document, owned); owned.add(registration)
  notifySiteAgentCapabilities(document)
  return () => {
    if (!owned.delete(registration)) return
    controller.abort(); notifySiteAgentCapabilities(document)
  }
}

export const siteAgentCapabilities = (document: Document): RegisteredSiteAgentCapabilities[] =>
  [...registrations.get(document) ?? []]
