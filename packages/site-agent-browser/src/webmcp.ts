import type { PageTools } from './page-tools.js'
import { NATIVE_PAGE_TOOL_PREFIX } from './capability-index.js'
import { canonicalCapabilityJson } from './capability-index.js'
import { SITE_AGENT_CAPABILITIES_CHANGED, siteAgentCapabilities,
  type RegisteredSiteAgentCapabilities, type SiteAgentCapabilityDefinition } from './capability-registry.js'
import { isSiteAgentPrivate, isSiteAgentVisible } from './observer.js'

type WebMcpTool = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint: boolean; untrustedContentHint: boolean; consequentialHint: boolean }
  execute: (input: unknown, options: { signal: AbortSignal }) => Promise<unknown>
}
type ModelContext = {
  registerTool: (tool: WebMcpTool, options: { signal: AbortSignal }) => Promise<void>
}

/** The October 2026 document-first WebMCP producer API; absence never installs a fake native API. */
export const registerPageWebMcp = async (document: Document, tools: PageTools,
  roots: () => readonly Element[] = () => [document.documentElement]): Promise<() => void> => {
  const context = (document as Document & { modelContext?: ModelContext }).modelContext
  if (!context?.registerTool) return () => undefined
  const owner = new AbortController()
  const published = new Map<SiteAgentCapabilityDefinition, { controller: AbortController; metadata: string }>()
  let sequence = 0
  let pending = Promise.resolve()
  const available = (registration: RegisteredSiteAgentCapabilities) => !registration.signal.aborted
    && registration.root.isConnected && !isSiteAgentPrivate(registration.root) && isSiteAgentVisible(registration.root)
    && roots().some((root) => root.contains(registration.root))
  const metadata = ({ name, description, inputSchema, annotations }: SiteAgentCapabilityDefinition) =>
    canonicalCapabilityJson({ name, description, inputSchema, annotations: annotations ?? {} })
  const publish = async () => {
    const registrations = siteAgentCapabilities(document).filter(available)
    const definitions = registrations.flatMap((registration) => registration.definitions)
    for (const [definition, entry] of published) {
      if (!definitions.includes(definition) || entry.metadata !== metadata(definition)) {
        entry.controller.abort(); published.delete(definition)
      }
    }
    for (const definition of definitions) {
      if (owner.signal.aborted || published.has(definition)) continue
      const controller = new AbortController()
      const stamp = metadata(definition)
      await context.registerTool({ ...definition,
        name: `${NATIVE_PAGE_TOOL_PREFIX}${definition.name.slice(0, 80)}_${++sequence}`,
        execute: async (input, { signal }) => {
          const combined = AbortSignal.any([owner.signal, controller.signal, signal])
          if (combined.aborted || metadata(definition) !== stamp
            || !siteAgentCapabilities(document).some((registration) =>
              registration.definitions.includes(definition) && available(registration))) {
            return { status: 'failed', error: 'stale_capability' }
          }
          const observation = await tools.inspect(combined)
          const value = observation.value as { capabilityFingerprint?: string; capabilities?: { name: string; ref: string }[] } | undefined
          const capability = value?.capabilities?.find((item) => item.name === definition.name)
          return capability && value?.capabilityFingerprint ? tools.execute('page_tool_execute', {
            ref: capability.ref, capabilityFingerprint: value.capabilityFingerprint, arguments: input,
          }, combined) : { status: 'failed', error: 'stale_capability' }
        },
      }, { signal: AbortSignal.any([owner.signal, controller.signal]) })
      published.set(definition, { controller, metadata: stamp })
    }
  }
  const reconcile = () => { pending = pending.then(publish).catch(() => {
    for (const entry of published.values()) entry.controller.abort()
    published.clear()
  }) }
  const mutations = typeof MutationObserver === 'undefined' ? null : new MutationObserver(reconcile)
  try {
    for (const descriptor of tools.descriptors) {
      await context.registerTool({ ...descriptor, name: `${NATIVE_PAGE_TOOL_PREFIX}${descriptor.name}`,
        execute: (input, { signal }) => tools.execute(descriptor.name, input,
          AbortSignal.any([owner.signal, signal])),
      }, { signal: owner.signal })
    }
    await publish()
    document.addEventListener?.(SITE_AGENT_CAPABILITIES_CHANGED, reconcile)
    if (document.body) mutations?.observe(document.body, { childList: true, subtree: true, attributes: true })
  } catch (error) {
    owner.abort()
    for (const entry of published.values()) entry.controller.abort()
    throw error
  }
  return () => {
    owner.abort(); mutations?.disconnect()
    document.removeEventListener?.(SITE_AGENT_CAPABILITIES_CHANGED, reconcile)
    for (const entry of published.values()) entry.controller.abort()
    published.clear()
  }
}
