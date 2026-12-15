import { isRecord, type SiteAgentResult } from './contract.js'
import { isSiteAgentPrivate, isSiteAgentVisible, siteAgentControlName, type ObservedControl } from './observer.js'
import type { PageToolDescriptor } from './page-tools.js'
import { validateSiteAgentCapabilityInput } from './capability-input.js'
import { executeSiteAgentCallback } from './capability-execution.js'
import { SITE_AGENT_CAPABILITIES_CHANGED, siteAgentCapabilities,
  type RegisteredSiteAgentCapabilities, type SiteAgentCapabilityDefinition } from './capability-registry.js'

export const NATIVE_PAGE_TOOL_PREFIX = 'nessie_site_agent.'
type Annotations = { readOnlyHint: boolean; untrustedContentHint: boolean; consequentialHint: boolean }
export type ObservedCapability = {
  ref: string; name: string; description: string; inputSchema: Record<string, unknown>; annotations?: Annotations
  scope?: { ref: string; name: string }
}
export type CapabilitySnapshot = {
  capabilityFingerprint: string; capabilityStatus: 'ready' | 'unavailable' | 'truncated'
  capabilities: ObservedCapability[]
}
export type RegisteredPageTool = {
  name: string; description: string; inputSchema?: Record<string, unknown>; annotations?: Annotations
  window: Window; origin: string
}
export type PageModelContext = EventTarget & {
  getTools: () => Promise<RegisteredPageTool[]>
  executeTool: (tool: RegisteredPageTool, input: Record<string, unknown>,
    options: { signal: AbortSignal }) => Promise<string>
}
type LocalCapability = { registration: RegisteredSiteAgentCapabilities; definition: SiteAgentCapabilityDefinition }
const bytes = (value: string): number => new TextEncoder().encode(value).length

/** Stable JSON without executing source, accepting cycles, or retaining page-owned objects. */
export const canonicalCapabilityJson = (value: unknown, depth = 0): string => {
  if (depth > 16) throw new Error('capability_too_deep')
  if (value === null || typeof value === 'boolean' || typeof value === 'string'
    || (typeof value === 'number' && Number.isFinite(value))) return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => canonicalCapabilityJson(item, depth + 1)).join(',')}]`
  if (!isRecord(value)) throw new Error('invalid_capability')
  return `{${Object.keys(value).sort().map((key) =>
    `${JSON.stringify(key)}:${canonicalCapabilityJson(value[key], depth + 1)}`).join(',')}}`
}
/** What one screen's page tools may declare. Past any of these the whole screen's index is withdrawn. */
export const SITE_AGENT_CAPABILITY_LIMITS = {
  definitions: 64, descriptionCharacters: 500, schemaBytes: 8_000, totalBytes: 32_000,
} as const
type DeclaredCapability = { name: string; description: string; inputSchema?: Record<string, unknown>
  annotations?: { readOnlyHint?: boolean; consequentialHint?: boolean } }
/** A declared tool as the index lists it: canonical schema, annotations made explicit. */
const indexedDefinition = (tool: DeclaredCapability) => ({ name: tool.name, description: tool.description,
  inputSchema: JSON.parse(canonicalCapabilityJson(tool.inputSchema ?? { type: 'object' })) as Record<string, unknown>,
  annotations: { readOnlyHint: tool.annotations?.readOnlyHint === true, untrustedContentHint: true,
    consequentialHint: tool.annotations?.consequentialHint !== false } })
const invalidDeclaration = (tool: DeclaredCapability): boolean => !/^[a-zA-Z0-9_.-]{1,128}$/.test(tool.name)
  || typeof tool.description !== 'string' || !tool.description.length
  || tool.description.length > SITE_AGENT_CAPABILITY_LIMITS.descriptionCharacters
/**
 * Whether one screen's declared tools would be indexed, by the index's own
 * measure: `invalid` and `truncated` empty the whole screen's page tools, so
 * an owner tests its declarations against this rather than a figure of its own.
 */
export const siteAgentCapabilitiesFit = (tools: readonly DeclaredCapability[]): 'ready' | 'invalid' | 'truncated' => {
  const definitions: ReturnType<typeof indexedDefinition>[] = []
  for (const tool of tools) {
    if (invalidDeclaration(tool)) return 'invalid'
    if (bytes(JSON.stringify(tool.inputSchema ?? { type: 'object' })) > SITE_AGENT_CAPABILITY_LIMITS.schemaBytes) {
      return 'truncated'
    }
    definitions.push(indexedDefinition(tool))
    if (definitions.length > SITE_AGENT_CAPABILITY_LIMITS.definitions
      || bytes(canonicalCapabilityJson(definitions)) > SITE_AGENT_CAPABILITY_LIMITS.totalBytes) return 'truncated'
  }
  return 'ready'
}
const fingerprint = async (value: unknown): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalCapabilityJson(value)))
  return [...new Uint8Array(digest)].map((item) => item.toString(16).padStart(2, '0')).join('')
}
const bounded = async <T>(promise: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([promise, new Promise<T>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('capability_timeout')), 2_000)
    })])
  } finally { clearTimeout(timer) }
}

/** Ephemeral current-document index. Native metadata is untrusted and never a durable procedure. */
export class WebMcpCapabilityIndex {
  private definitions: Omit<ObservedCapability, 'ref'>[] = []
  private entries: { key: string; definition: Omit<ObservedCapability, 'ref' | 'scope'> }[] = []
  private native = new Map<string, RegisteredPageTool>()
  private local = new Map<string, LocalCapability>()
  private leases = new Map<string, { key: string; definition: string }>()
  /** References to read-only, page-independent functions: only these outlive a page redraw. */
  private standing = new Map<string, { fingerprint: string; page: string; local: LocalCapability }>()
  private status: CapabilitySnapshot['capabilityStatus'] = 'ready'
  private revision = 0
  private registryRevision = 0
  private disposed = false
  private context: PageModelContext | undefined
  private current: CapabilitySnapshot | undefined
  private controls: unknown[] = []
  private descriptors: PageToolDescriptor[] = []
  private readonly changed = () => {
    this.registryRevision += 1
    this.standing.clear()
    this.invalidate()
    this.onChange()
    void this.refresh().catch(() => undefined)
  }

  constructor(private readonly document: Document, private readonly onChange: () => void,
    private readonly roots: () => readonly Element[] = () => [document.documentElement],
    /** The caller's page epoch. A reference outliving redraws never outlives the page it was observed on. */
    private readonly page: () => string = () => '') {
    this.context = (document as Document & { modelContext?: PageModelContext }).modelContext
    this.context?.addEventListener?.('toolchange', this.changed)
    this.document.addEventListener?.(SITE_AGENT_CAPABILITIES_CHANGED, this.changed)
  }

  invalidate(): void { this.leases.clear(); this.current = undefined; this.revision += 1 }

  invalidateInteraction(): void { this.registryRevision++; this.invalidate() }

  private async refresh(): Promise<void> {
    const revision = this.revision
    let definitions: Omit<ObservedCapability, 'ref'>[] = []
    let entries: typeof this.entries = []
    const native = new Map<string, RegisteredPageTool>()
    const local = new Map<string, LocalCapability>()
    let status: CapabilitySnapshot['capabilityStatus'] = 'ready'
    try {
        const tools: { key: string; tool: RegisteredPageTool | SiteAgentCapabilityDefinition }[] = []
        for (const registration of siteAgentCapabilities(this.document)) {
          if (!this.localAvailable(registration)) continue
          for (const [index, definition] of registration.definitions.entries()) {
            const key = `local:${registration.id}:${index}`
            local.set(key, { registration, definition }); tools.push({ key, tool: definition })
          }
        }
        if (this.context) {
        if (!this.context.getTools || !this.context.executeTool) throw new Error('native_api_incomplete')
        const registered = await bounded(this.context.getTools())
        if (!Array.isArray(registered)) throw new Error('invalid_native_registry')
        for (const tool of registered) {
          if (tool.window !== this.document.defaultView || tool.origin !== this.document.location.origin) continue
          if (typeof tool.name !== 'string') throw new Error('invalid_native_tool')
          if (tool.name.startsWith(NATIVE_PAGE_TOOL_PREFIX)) continue
          const key = `native:${tool.name}`
          if (native.has(key)) throw new Error('duplicate_native_tool')
          native.set(key, tool); tools.push({ key, tool })
        }
        }
        for (const { key, tool } of tools) {
          if (invalidDeclaration(tool)) throw new Error('invalid_native_tool')
          const schema = tool.inputSchema ?? { type: 'object' }
          if (!isRecord(schema)) throw new Error('invalid_native_schema')
          if (bytes(JSON.stringify(schema)) > SITE_AGENT_CAPABILITY_LIMITS.schemaBytes) {
            status = 'truncated'; definitions = []; entries = []; native.clear(); local.clear(); break
          }
          const definition = indexedDefinition({ ...tool, inputSchema: schema })
          definitions.push(definition)
          entries.push({ key, definition })
          if (definitions.length > SITE_AGENT_CAPABILITY_LIMITS.definitions
            || bytes(canonicalCapabilityJson(definitions)) > SITE_AGENT_CAPABILITY_LIMITS.totalBytes) {
            status = 'truncated'; definitions = []; entries = []; native.clear(); local.clear(); break
          }
        }
    } catch { status = 'unavailable'; definitions = []; entries = []; native.clear(); local.clear() }
    if (this.disposed || revision !== this.revision) throw new Error('stale_capabilities')
    definitions = [...new Map(definitions.map((definition) =>
      [canonicalCapabilityJson(definition), definition])).entries()]
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([, definition]) => definition)
    const before = canonicalCapabilityJson({ status: this.status, definitions: this.definitions })
    const after = canonicalCapabilityJson({ status, definitions })
    this.native = native
    this.local = local
    this.entries = entries
    this.status = status; this.definitions = definitions
    if (before !== after) {
      this.registryRevision += 1
      this.standing.clear()
      if (this.current) { this.invalidate(); this.onChange() }
    }
  }

  private localAvailable(registration: RegisteredSiteAgentCapabilities): boolean {
    return !registration.signal.aborted && registration.root.isConnected && !isSiteAgentPrivate(registration.root)
      && isSiteAgentVisible(registration.root) && this.roots().some((root) => root.contains(registration.root))
  }

  async inspect(controls: ObservedControl[], descriptors: PageToolDescriptor[],
    complete = true): Promise<CapabilitySnapshot> {
    await this.refresh()
    const revision = this.revision
    // Private labels, option values and URL/record data do not become a durable catalog through this digest.
    this.controls = [...new Set(controls.map(({ role, type, operations, gestures, modifiers }) =>
      canonicalCapabilityJson({ role, type: type ?? '', operations: operations ?? [],
        gestures: gestures ?? [], modifiers: modifiers ?? [] })))].sort()
    this.descriptors = descriptors
    const capabilityStatus = this.status === 'ready' && !complete ? 'truncated' : this.status
    const capabilityFingerprint = await fingerprint({ version: 1, status: capabilityStatus, tools: descriptors,
      native: this.definitions, controls: this.controls })
    if (this.disposed || revision !== this.revision) throw new Error('stale_capabilities')
    this.leases.clear()
    this.standing.clear()
    const capabilities = this.entries.map(({ key, definition }) => {
      const ref = `t-${crypto.randomUUID()}`
      this.leases.set(ref, { key, definition: canonicalCapabilityJson(definition) })
      const local = this.local.get(key)
      if (local?.definition.pageIndependent === true && local.definition.annotations?.readOnlyHint === true) {
        this.standing.set(ref, { fingerprint: capabilityFingerprint, page: this.page(), local })
      }
      const registration = local?.registration
      return { ref, ...definition, ...(registration ? { scope: { ref: `s-${registration.id}`,
        name: siteAgentControlName(registration.root).replace(/\s+/g, ' ').trim().slice(0, 160) } } : {}) }
    })
    this.current = { capabilityFingerprint, capabilityStatus, capabilities }
    return this.current
  }

  /** Retain only an unchanged application while its assistant closes; registry or business DOM changes still refuse. */
  retain(ref: string, expected: string): (() => boolean) | null {
    if (this.standingFor(ref, expected)) return () => Boolean(this.standingFor(ref, expected))
    const lease = this.leases.get(ref)
    const observed = this.current
    if (!lease || !observed || observed.capabilityFingerprint !== expected) return null
    const generation = this.registryRevision
    const registration = this.local.get(lease.key)?.registration
    const roots = registration ? [registration.root] : [...this.roots()]
    const markup = (element: Element): string => {
      const clone = element.cloneNode(true) as Element
      for (const node of clone.querySelectorAll('[data-nessie-site-agent-ignore], [data-nessie-assistant-panel]')) {
        (node.closest('.admin-overlay-slot') ?? node).remove()
      }
      return clone.innerHTML
    }
    const original = roots.map(markup)
    return () => {
      if (this.disposed || generation !== this.registryRevision || roots.some((root, index) =>
        !root.isConnected || markup(root) !== original[index])
        || (registration && !this.localAvailable(registration))) return false
      if (!registration && (roots.length !== this.roots().length
        || roots.some((root, index) => root !== this.roots()[index]))) return false
      this.current = observed; this.leases.set(ref, lease)
      return true
    }
  }

  private standingFor(ref: string, expected: string): LocalCapability | null {
    const found = this.standing.get(ref)
    return !this.disposed && found?.fingerprint === expected && found.page === this.page()
      && this.localAvailable(found.local.registration) ? found.local : null
  }

  private acceptable(schema: Record<string, unknown>, args: Record<string, unknown>): boolean {
    try { if (bytes(canonicalCapabilityJson(args)) > 16_000) return false }
    catch { return false }
    return validateSiteAgentCapabilityInput(schema, args)
  }

  async execute(ref: string, expected: string, args: Record<string, unknown>,
    signal?: AbortSignal): Promise<SiteAgentResult> {
    const independent = this.standingFor(ref, expected)
    if (independent) {
      if (!this.acceptable(independent.definition.inputSchema, args)) {
        return { status: 'failed', error: 'invalid_arguments' }
      }
      this.standing.delete(ref)
      this.leases.clear()
      return this.dispatch(args, signal, independent)
    }
    const lease = this.leases.get(ref)
    const observed = this.current
    const revision = this.revision
    // A partial generic page scan must not disable a complete, scoped application capability.
    // Native/unscoped tools still require the full observation; an incomplete registry never executes.
    const scopedPartial = lease && observed?.capabilityStatus === 'truncated'
      && this.status === 'ready' && this.local.has(lease.key)
    if (!lease || !observed || (observed.capabilityStatus !== 'ready' && !scopedPartial)
      || observed.capabilityFingerprint !== expected) return { status: 'failed', error: 'stale_capability' }
    try { if (bytes(canonicalCapabilityJson(args)) > 16_000) return { status: 'failed', error: 'invalid_arguments' } }
    catch { return { status: 'failed', error: 'invalid_arguments' } }
    try { await this.refresh() } catch { return { status: 'failed', error: 'stale_capability' } }
    if (signal?.aborted || revision !== this.revision || this.current !== observed || this.status !== 'ready') {
      return { status: 'failed', error: 'stale_capability' }
    }
    const definition = this.entries.find((tool) => tool.key === lease.key)?.definition
    const tool = this.native.get(lease.key)
    const local = this.local.get(lease.key)
    if ((!tool && !local) || !definition || canonicalCapabilityJson(definition) !== lease.definition
      || await fingerprint({ version: 1, status: observed.capabilityStatus, tools: this.descriptors,
        native: this.definitions, controls: this.controls }) !== expected) {
      return { status: 'failed', error: 'stale_capability' }
    }
    if (signal?.aborted || revision !== this.revision || (local && !this.localAvailable(local.registration))) {
      return { status: 'failed', error: 'stale_capability' }
    }
    if (!validateSiteAgentCapabilityInput(definition.inputSchema, args)) {
      return { status: 'failed', error: 'invalid_arguments' }
    }
    this.leases.clear()
    return this.dispatch(args, signal, local, tool)
  }

  /** The browser mediates the already registered callback. No eval, URL, hidden API, or remote registry is accepted. */
  private async dispatch(args: Record<string, unknown>, signal: AbortSignal | undefined,
    local: LocalCapability | undefined, tool?: RegisteredPageTool): Promise<SiteAgentResult> {
    try {
      const options = { signal: AbortSignal.any([signal ?? new AbortController().signal,
        local?.registration.signal ?? new AbortController().signal, AbortSignal.timeout(15_000)]) }
      const value = await executeSiteAgentCallback(options.signal, () => local
        ? local.definition.execute(args, options) : this.context!.executeTool(tool!, args, options))
      return bytes(JSON.stringify(value) ?? '') <= 32_000 ? { status: 'dispatched', value }
        : { status: 'outcome_unknown', error: 'result_too_large' }
    } catch { return { status: 'outcome_unknown', error: 'native_execution_failed' } }
  }

  dispose(): void {
    this.disposed = true; this.invalidate(); this.native.clear(); this.local.clear(); this.standing.clear()
    this.definitions = []; this.entries = []
    this.context?.removeEventListener?.('toolchange', this.changed)
    this.document.removeEventListener?.(SITE_AGENT_CAPABILITIES_CHANGED, this.changed)
  }
}
