import { isRecord, type SiteAgentResult } from './contract.js'
import { isSiteAgentPrivate, isSiteAgentVisible, type ObservedControl } from './observer.js'
import type { PageToolDescriptor } from './page-tools.js'
import { Validator } from '@cfworker/json-schema'
import { SITE_AGENT_CAPABILITIES_CHANGED, siteAgentCapabilities,
  type RegisteredSiteAgentCapabilities, type SiteAgentCapabilityDefinition } from './capability-registry.js'

export const NATIVE_PAGE_TOOL_PREFIX = 'nessie_site_agent.'
type Annotations = { readOnlyHint: boolean; untrustedContentHint: boolean; consequentialHint: boolean }
export type ObservedCapability = {
  ref: string; name: string; description: string; inputSchema: Record<string, unknown>; annotations?: Annotations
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
  executeTool: (tool: RegisteredPageTool, input: Record<string, unknown>, options: { signal: AbortSignal }) => Promise<string>
}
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
  private native = new Map<string, RegisteredPageTool>()
  private local = new Map<string, { registration: RegisteredSiteAgentCapabilities; definition: SiteAgentCapabilityDefinition }>()
  private leases = new Map<string, { name: string; definition: string }>()
  private status: CapabilitySnapshot['capabilityStatus'] = 'ready'
  private revision = 0
  private disposed = false
  private context: PageModelContext | undefined
  private current: CapabilitySnapshot | undefined
  private controls: unknown[] = []
  private descriptors: PageToolDescriptor[] = []
  private readonly changed = () => {
    this.invalidate()
    this.onChange()
    void this.refresh().catch(() => undefined)
  }

  constructor(private readonly document: Document, private readonly onChange: () => void,
    private readonly roots: () => readonly Element[] = () => [document.documentElement]) {
    this.context = (document as Document & { modelContext?: PageModelContext }).modelContext
    this.context?.addEventListener?.('toolchange', this.changed)
    this.document.addEventListener?.(SITE_AGENT_CAPABILITIES_CHANGED, this.changed)
  }

  invalidate(): void { this.leases.clear(); this.current = undefined; this.revision += 1 }

  private async refresh(): Promise<void> {
    const revision = this.revision
    let definitions: Omit<ObservedCapability, 'ref'>[] = []
    const native = new Map<string, RegisteredPageTool>()
    const local = new Map<string, { registration: RegisteredSiteAgentCapabilities; definition: SiteAgentCapabilityDefinition }>()
    let status: CapabilitySnapshot['capabilityStatus'] = 'ready'
    try {
        const tools: (RegisteredPageTool | SiteAgentCapabilityDefinition)[] = []
        for (const registration of siteAgentCapabilities(this.document)) {
          if (!this.localAvailable(registration)) continue
          for (const definition of registration.definitions) {
            if (local.has(definition.name)) throw new Error('duplicate_native_tool')
            local.set(definition.name, { registration, definition }); tools.push(definition)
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
          if (local.has(tool.name)) throw new Error('duplicate_native_tool')
          native.set(tool.name, tool); tools.push(tool)
        }
        }
        for (const tool of tools) {
          if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(tool.name) || typeof tool.description !== 'string'
            || !tool.description.length || tool.description.length > 500
            || definitions.some((definition) => definition.name === tool.name)) {
            throw new Error('invalid_native_tool')
          }
          const schema = tool.inputSchema ?? { type: 'object' }
          if (!isRecord(schema)) throw new Error('invalid_native_schema')
          if (bytes(JSON.stringify(schema)) > 8_000) {
            status = 'truncated'; definitions = []; native.clear(); local.clear(); break
          }
          const definition = { name: tool.name, description: tool.description,
            inputSchema: JSON.parse(canonicalCapabilityJson(schema)) as Record<string, unknown>, annotations: {
              readOnlyHint: tool.annotations?.readOnlyHint === true,
              untrustedContentHint: true, consequentialHint: tool.annotations?.consequentialHint !== false,
            } }
          definitions.push(definition)
          if (definitions.length > 64 || bytes(canonicalCapabilityJson(definitions)) > 32_000) {
            status = 'truncated'; definitions = []; native.clear(); local.clear(); break
          }
        }
    } catch { status = 'unavailable'; definitions = []; native.clear(); local.clear() }
    if (this.disposed || revision !== this.revision) throw new Error('stale_capabilities')
    definitions.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
    const before = canonicalCapabilityJson({ status: this.status, definitions: this.definitions })
    const after = canonicalCapabilityJson({ status, definitions })
    this.native = native
    this.local = local
    this.status = status; this.definitions = definitions
    if (this.current && before !== after) { this.invalidate(); this.onChange() }
  }

  private localAvailable(registration: RegisteredSiteAgentCapabilities): boolean {
    return !registration.signal.aborted && registration.root.isConnected && !isSiteAgentPrivate(registration.root)
      && isSiteAgentVisible(registration.root) && this.roots().some((root) => root.contains(registration.root))
  }

  async inspect(controls: ObservedControl[], descriptors: PageToolDescriptor[], complete = true): Promise<CapabilitySnapshot> {
    await this.refresh()
    const revision = this.revision
    // Private labels, option values and URL/record data do not become a durable catalog through this digest.
    this.controls = [...new Set(controls.map(({ role, type, operations }) =>
      canonicalCapabilityJson({ role, type: type ?? '', operations: operations ?? [] })))].sort()
    this.descriptors = descriptors
    const capabilityStatus = this.status === 'ready' && !complete ? 'truncated' : this.status
    const capabilityFingerprint = await fingerprint({ version: 1, status: capabilityStatus, tools: descriptors,
      native: this.definitions, controls: this.controls })
    if (this.disposed || revision !== this.revision) throw new Error('stale_capabilities')
    this.leases.clear()
    const capabilities = this.definitions.map((definition) => {
      const ref = `t-${crypto.randomUUID()}`
      this.leases.set(ref, { name: definition.name, definition: canonicalCapabilityJson(definition) })
      return { ref, ...definition }
    })
    this.current = { capabilityFingerprint, capabilityStatus, capabilities }
    return this.current
  }

  async execute(ref: string, expected: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<SiteAgentResult> {
    const lease = this.leases.get(ref)
    const observed = this.current
    const revision = this.revision
    if (!lease || !observed || observed.capabilityStatus !== 'ready'
      || observed.capabilityFingerprint !== expected) return { status: 'failed', error: 'stale_capability' }
    try { if (bytes(canonicalCapabilityJson(args)) > 16_000) return { status: 'failed', error: 'invalid_arguments' } }
    catch { return { status: 'failed', error: 'invalid_arguments' } }
    try { await this.refresh() } catch { return { status: 'failed', error: 'stale_capability' } }
    if (signal?.aborted || revision !== this.revision || this.current !== observed || this.status !== 'ready') {
      return { status: 'failed', error: 'stale_capability' }
    }
    const definition = this.definitions.find((tool) => tool.name === lease.name)
    const tool = this.native.get(lease.name)
    const local = this.local.get(lease.name)
    if ((!tool && !local) || !definition || canonicalCapabilityJson(definition) !== lease.definition
      || await fingerprint({ version: 1, status: this.status, tools: this.descriptors,
        native: this.definitions, controls: this.controls }) !== expected) {
      return { status: 'failed', error: 'stale_capability' }
    }
    if (signal?.aborted || revision !== this.revision || (local && !this.localAvailable(local.registration))) {
      return { status: 'failed', error: 'stale_capability' }
    }
    try {
      const validator = new Validator(definition.inputSchema)
      if (!validator.validate(args).valid) return { status: 'failed', error: 'invalid_arguments' }
    } catch { return { status: 'unsupported', error: 'unsupported_native_schema' } }
    // The browser mediates the already registered callback. No eval, URL, hidden API, or remote registry is accepted.
    this.leases.clear()
    try {
      const options = { signal: AbortSignal.any([signal ?? new AbortController().signal,
        local?.registration.signal ?? new AbortController().signal, AbortSignal.timeout(15_000)]) }
      const value = local ? await local.definition.execute(args, options) : await this.context!.executeTool(tool!, args, options)
      return bytes(JSON.stringify(value) ?? '') <= 32_000 ? { status: 'dispatched', value }
        : { status: 'outcome_unknown', error: 'result_too_large' }
    } catch { return { status: 'outcome_unknown', error: 'native_execution_failed' } }
  }

  dispose(): void {
    this.disposed = true; this.invalidate(); this.native.clear(); this.local.clear(); this.definitions = []
    this.context?.removeEventListener?.('toolchange', this.changed)
    this.document.removeEventListener?.(SITE_AGENT_CAPABILITIES_CHANGED, this.changed)
  }
}
