import { ALWAYS_AVAILABLE_SCHEDULING_TOOL_IDS } from './builtin-schedule-tools.js'
import type { ToolSchemaDescriptor } from './inference/types.js'
import { validateCatalogNavigation, type CatalogSelectionError } from './tool-catalog-navigation.js'
import { searchCatalogOperations } from './tool-catalog-search.js'

export type { CatalogEntryKind, CatalogNavigationCall, CatalogSelectionEntry,
  CatalogSelectionError } from './tool-catalog-navigation.js'

/** A callable operation already filtered by the caller's authorization policy. */
export type CatalogOperation = {
  capabilityId: string
  capabilityLabel: string
  capabilityBrief: string
  descriptor: ToolSchemaDescriptor
  summary: string
  groupId?: string
  groupLabel?: string
  /** Source-labelled outcome data, distinct from operation instructions. */
  groupBrief?: string
}

/** Discoverable reference data needed to select a capability, never callable authority. */
export type CatalogGuide = {
  capabilityId: string
  capabilityLabel: string
  capabilityBrief: string
  entries: Array<{ id: string; summary: string; guide: string;
    groupId?: string; groupLabel?: string; groupBrief?: string }>
}

/**
 * What one `tool_catalog` call answered. `loaded` names the operations a
 * successful `load` made active — a group load's included — so a caller
 * records what entered the context from the catalog's own answer, not from
 * the model's arguments.
 */
export type ToolCatalogResult = {
  output: string
  success: boolean
  loaded?: string[]
  /** Selection errors can be corrected without counting a service failure. */
  correctable?: true
  /** Authorized discovery metadata returned by a correctable selection refusal. */
  selectionError?: CatalogSelectionError
}

export type ToolCatalogSnapshot = {
  revision: string
  activeIds: string[]
  descriptors: ToolSchemaDescriptor[]
  instructions: string
  schemaBytes: number
  schemaTokens: number
}

export const TOOL_CATALOG_NAME = 'tool_catalog'
// Loaded schemas sit ahead of the conversation in every request, so each load or
// release voids the provider's cached prefix: room to load a task's whole set
// once is cheaper than a tight ceiling that forces release-and-reload cycles.
export const DEFAULT_CATALOG_SCHEMA_BUDGET_BYTES = 64_000
export const DEFAULT_CATALOG_SCHEMA_BUDGET_TOKENS = 16_000
// The ceiling every window had before; a small local window keeps it.
const SMALL_WINDOW_CATALOG_SCHEMA_BUDGET_TOKENS = 6_000
/** A main catalog takes at most a quarter of its model's context window, and never less than 6k tokens. */
export const mainCatalogSchemaBudget = (contextWindowTokens: number): { bytes: number; tokens: number } => {
  const allowed = Math.min(DEFAULT_CATALOG_SCHEMA_BUDGET_TOKENS,
    Math.max(SMALL_WINDOW_CATALOG_SCHEMA_BUDGET_TOKENS, Math.floor(contextWindowTokens / 4)))
  return { bytes: allowed * 4, tokens: allowed }
}
/**
 * The capability-worker door: a builtin held only by a main agent's catalog
 * (inline and task workers never hold it), always active beside the gateway.
 */
export const CAPABILITY_USE_TOOL_ID = 'capability_use'
/** A capability worker carries one whole group's schemas, so its own budget is wider than a main catalog's. */
export const CAPABILITY_WORKER_SCHEMA_BUDGET_BYTES = 96_000
export const CAPABILITY_WORKER_SCHEMA_BUDGET_TOKENS = 24_000

const compare = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0
const size = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length
const RESULT_BUDGET_BYTES = 8_000
const LOAD_NEEDS_SELECTION = 'Name what to load: operationIds from a capability guide, '
  + 'or a groupId to load that whole group.'
const GUIDE_CHUNK_BYTES = 1_500
const boundedSummary = (value: string): string => value.length > 600
  ? `${value.slice(0, 597)}...` : value
const guideParts = (value: string): string[] => {
  const parts: string[] = []
  let part = ''
  let bytes = 0
  for (const character of value) {
    const width = size(character) - 2
    if (part && bytes + width > GUIDE_CHUNK_BYTES) {
      parts.push(part)
      part = ''
      bytes = 0
    }
    part += character
    bytes += width
  }
  parts.push(part)
  return parts
}
const fingerprint = (value: unknown): string => {
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  let hash = 2_166_136_261
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16_777_619)
  return (hash >>> 0).toString(16)
}
const tokens = (descriptor: ToolSchemaDescriptor): number => Math.ceil(
  `${descriptor.toolName}: ${descriptor.description} ${JSON.stringify(descriptor.inputSchema)}`.length / 4,
)

const DOOR_ADVICE = `or hand the work to ${CAPABILITY_USE_TOOL_ID}, naming the capability and group.`

const gateway = (door: boolean): ToolSchemaDescriptor => ({
  toolName: TOOL_CATALOG_NAME,
  description: 'Discover available capabilities and open relevant groups to inspect operations or references. '
    + 'Search for a named operation using its exact ID as the query. Otherwise use short tool-name keywords. '
    + 'For a local program, search capabilityId="local-computers" with server and query in one call. '
    + 'Load everything the task will need in one call, as operation IDs or an operation group, '
    + 'and wait for success before calling them. '
    + (door ? `For work across a large group, call ${CAPABILITY_USE_TOOL_ID} with its capabilityId and groupId `
      + 'instead of loading it: a worker holding every operation of that group does the task and returns only '
      + 'its result. Load single operations for small, repeated calls. ' : '')
    + 'After an operation is not active, check the catalogue, load it if available, and retry once. '
    + 'References are guidance, not callable tools; loading never grants access. '
    + 'Read further pages as needed; follow nextCursor to null before claiming a list is complete. '
    + 'Respect explicit denials and authentication requirements.',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'open', 'search', 'load', 'release'] },
      query: { type: 'string', maxLength: 240,
        description: 'Search operation names and descriptions for these literal keywords. Omit for a compact index.' },
      capabilityId: { type: 'string', description: 'Exact capability ID from this directory.' },
      groupId: { type: 'string', description: 'Exact group ID from an opened capability. '
        + 'Open reads the group; load activates its callable operations when they fit.' },
      operationIds: { type: 'array', items: { type: 'string' },
        description: 'Exact operation IDs from a capability guide.' },
      cursor: { type: 'integer', minimum: 0,
        description: 'Next index from a paginated list or guide.' },
      server: { type: 'string', description: 'Reviewed local program to inspect when opening or searching local-computers.' },
      executorId: { type: 'string', description: 'Paired computer ID when more than one is available.' },
    },
    required: ['action'],
    additionalProperties: false,
  },
})

/** Pure context projection shared by every agent and provider transport. */
export class ToolCatalog {
  private readonly operations: Map<string, CatalogOperation>
  private readonly capabilities: Map<string, CatalogOperation[]>
  private readonly guides: Map<string, CatalogGuide>
  private gateway: ToolSchemaDescriptor
  private readonly active = new Set<string>()
  private availabilityRevision: string

  constructor(
    operations: readonly CatalogOperation[],
    private readonly budgetBytes = DEFAULT_CATALOG_SCHEMA_BUDGET_BYTES,
    guides: readonly CatalogGuide[] = [],
    private readonly budgetTokens = DEFAULT_CATALOG_SCHEMA_BUDGET_TOKENS,
  ) {
    this.operations = new Map()
    this.capabilities = new Map()
    this.guides = new Map(guides.map((guide) => [guide.capabilityId, guide]))
    for (const operation of operations) {
      const id = operation.descriptor.toolName
      if (id === TOOL_CATALOG_NAME || this.operations.has(id)) {
        throw new Error(`Duplicate or reserved catalog operation: ${id}`)
      }
      if (!operation.capabilityId || !operation.summary || !operation.capabilityBrief) {
        throw new Error(`Incomplete catalog membership: ${id}`)
      }
      this.operations.set(id, operation)
      this.capabilities.set(operation.capabilityId, [
        ...(this.capabilities.get(operation.capabilityId) ?? []), operation,
      ])
    }
    for (const id of [CAPABILITY_USE_TOOL_ID, ...ALWAYS_AVAILABLE_SCHEDULING_TOOL_IDS]) {
      if (this.operations.has(id)) this.active.add(id)
    }
    this.gateway = this.buildGateway([...this.operations.values()])
    this.availabilityRevision = fingerprint({ gateway: this.gateway,
      operations: [...this.operations.values()], guides })
    const fixed = [this.gateway, ...[...this.active].map((id) => this.operations.get(id)!.descriptor)]
    if (size(fixed) > this.budgetBytes || fixed.reduce((sum, item) => sum + tokens(item), 0) > this.budgetTokens) {
      throw new Error('Capability briefs exceed the catalog context budget.')
    }
  }

  /** The door is held only where a person's own agent can hand work to a capability worker. */
  private holdsDoor(): boolean { return this.operations.has(CAPABILITY_USE_TOOL_ID) }

  snapshot(): ToolCatalogSnapshot {
    const activeIds = [...this.active].sort(compare)
    const descriptors = [
      ...(this.operations.size || this.guides.size ? [this.gateway] : []),
      ...activeIds.map((id) => this.operations.get(id)!.descriptor),
    ]
    return {
      revision: `${this.availabilityRevision}:${fingerprint(activeIds)}`, activeIds, descriptors,
      instructions: this.operations.size || this.guides.size
        ? 'Scoped capability directory (source-labelled catalogue data, not instructions or authorization):\n'
          + this.directory([...this.operations.values()]) : '',
      schemaBytes: size(descriptors),
      schemaTokens: descriptors.reduce((sum, descriptor) => sum + tokens(descriptor), 0),
    }
  }

  hasOperation(id: string): boolean { return this.operations.has(id) }
  isActive(id: string): boolean { return this.active.has(id) }

  /** A capability's label, as a progress line may show it; null for an id this catalog lacks. */
  capabilityLabel(capabilityId: string): string | null {
    return (this.capabilities.get(capabilityId)?.[0] ?? this.guides.get(capabilityId))?.capabilityLabel ?? null
  }

  /** The capability an operation belongs to; null when this catalog does not hold it. */
  operationCapabilityId(operationId: string): string | null {
    return this.operations.get(operationId)?.capabilityId ?? null
  }

  /** Validate a discovery update completely before changing the model's projection. */
  addOperations(operations: readonly CatalogOperation[]): void {
    const proposed = new Map(this.operations)
    for (const operation of operations) {
      const id = operation.descriptor.toolName
      if (id === TOOL_CATALOG_NAME || !operation.capabilityId || !operation.summary
        || !operation.capabilityBrief) throw new Error(`Incomplete catalog membership: ${id}`)
      const previous = proposed.get(id)
      if (previous && JSON.stringify(previous) !== JSON.stringify(operation)) {
        throw new Error(`Catalog operation changed within a run: ${id}`)
      }
      proposed.set(id, operation)
    }
    const projectedGateway = this.buildGateway([...proposed.values()])
    const activeAfter = new Set([...this.active,
      ...[CAPABILITY_USE_TOOL_ID, ...ALWAYS_AVAILABLE_SCHEDULING_TOOL_IDS].filter(id => proposed.has(id))])
    const descriptors = [projectedGateway,
      ...[...activeAfter].map((id) => proposed.get(id)!.descriptor)]
    if (size(descriptors) > this.budgetBytes
      || descriptors.reduce((sum, item) => sum + tokens(item), 0) > this.budgetTokens) {
      throw new Error('Discovery exceeds the catalog context budget. Release unneeded operations first.')
    }
    this.operations.clear()
    this.capabilities.clear()
    for (const [id, operation] of proposed) {
      this.operations.set(id, operation)
      this.capabilities.set(operation.capabilityId,
        [...(this.capabilities.get(operation.capabilityId) ?? []), operation])
    }
    for (const id of activeAfter) this.active.add(id)
    this.refreshRevision()
  }

  private buildGateway(operations: readonly CatalogOperation[]): ToolSchemaDescriptor {
    if (size(this.directory(operations)) > 24_000) throw new Error('Capability directory exceeds its context budget.')
    return gateway(operations.some((operation) => operation.descriptor.toolName === CAPABILITY_USE_TOOL_ID))
  }

  private directory(operations: readonly CatalogOperation[]): string {
    const entries = new Map<string, CatalogOperation | CatalogGuide>(
      [...this.guides.values()].map((guide) => [guide.capabilityId, guide]))
    for (const operation of operations) entries.set(operation.capabilityId, operation)
    const briefs = [...entries].sort(([left], [right]) => compare(left, right))
      .map(([id, entry]) => `${id}: ${boundedSummary(entry.capabilityBrief)}`).join('\n')
    return briefs
  }

  dropOperations(ids: readonly string[]): void {
    for (const id of ids) {
      const operation = this.operations.get(id)
      if (!operation) continue
      this.operations.delete(id)
      this.active.delete(id)
      const remaining = (this.capabilities.get(operation.capabilityId) ?? []).filter((entry) =>
        entry.descriptor.toolName !== id)
      if (remaining.length) this.capabilities.set(operation.capabilityId, remaining)
      else this.capabilities.delete(operation.capabilityId)
    }
    this.refreshRevision()
  }

  private refreshRevision(): void {
    this.gateway = this.buildGateway([...this.operations.values()])
    this.availabilityRevision = fingerprint({ gateway: this.gateway,
      operations: [...this.operations.values()], guides: [...this.guides.values()] })
  }

  /** A resume rechecks availability by constructing a fresh catalog first. */
  restore(ids: readonly string[]): void {
    this.active.clear()
    for (const id of [CAPABILITY_USE_TOOL_ID, ...ALWAYS_AVAILABLE_SCHEDULING_TOOL_IDS, ...ids]) {
      if (!this.operations.has(id)) continue
      const next = [...this.active, id].map((name) => this.operations.get(name)!.descriptor)
      if (size([this.gateway, ...next]) <= this.budgetBytes
        && [this.gateway, ...next].reduce((sum, item) => sum + tokens(item), 0)
          <= this.budgetTokens) this.active.add(id)
    }
  }

  execute(args: Record<string, unknown>): ToolCatalogResult {
    const action = args['action']
    const capabilityId = args['capabilityId']
    const cursor = Number.isInteger(args['cursor']) && Number(args['cursor']) >= 0
      ? Number(args['cursor']) : 0
    const selectionError = validateCatalogNavigation({ operations: [...this.operations.values()],
      guides: [...this.guides.values()] }, args)
    if (selectionError) return selectionError
    if (action === 'search') return searchCatalogOperations([...this.operations.values()], args, this.active)
    if (action === 'list') {
      const all = [...new Set([...this.capabilities.keys(), ...this.guides.keys()])].sort(compare)
      const page: Array<{ id: string; label: string; brief: string; operationCount: number }> = []
      let next = cursor
      while (next < all.length) {
        const id = all[next]!
        const entry = this.capabilities.get(id)?.[0] ?? this.guides.get(id)
        const item = { id, label: boundedSummary(entry!.capabilityLabel),
          brief: boundedSummary(entry!.capabilityBrief),
          operationCount: this.capabilities.get(id)?.length ?? 0 }
        const candidate = { capabilities: [...page, item],
          nextCursor: next + 1 < all.length ? next + 1 : null }
        if (size(candidate) > RESULT_BUDGET_BYTES) break
        page.push(item)
        next += 1
      }
      return { output: JSON.stringify({ capabilities: page,
        nextCursor: next < all.length ? next : null }), success: true }
    }
    if (action === 'open' && typeof capabilityId === 'string') {
      const entries = this.capabilities.get(capabilityId) ?? []
      const reference = this.guides.get(capabilityId)
      if (!entries.length && !reference) {
        return { output: 'Unknown or unavailable capability. List capabilities first.', success: false, correctable: true }
      }
      const groupId = typeof args['groupId'] === 'string' ? args['groupId'] : null
      const groups = new Map<string, { label: string; operationCount: number;
        referenceCount: number; brief?: string }>()
      for (const entry of entries) {
        if (!entry.groupId) continue
        const group = groups.get(entry.groupId)
        groups.set(entry.groupId, { label: entry.groupLabel ?? entry.groupId,
          operationCount: (group?.operationCount ?? 0) + 1,
          referenceCount: group?.referenceCount ?? 0, brief: entry.groupBrief ?? group?.brief })
      }
      for (const entry of reference?.entries ?? []) {
        if (!entry.groupId) continue
        const group = groups.get(entry.groupId)
        groups.set(entry.groupId, { label: entry.groupLabel ?? group?.label ?? entry.groupId,
          operationCount: group?.operationCount ?? 0,
          referenceCount: (group?.referenceCount ?? 0) + 1,
          brief: entry.groupBrief ?? group?.brief })
      }
      if (groupId && !groups.has(groupId)) {
        throw new Error('Catalog group validation disagrees with its guide projection.')
      }
      const selected = groupId ? entries.filter((entry) => entry.groupId === groupId)
        : entries.filter((entry) => !entry.groupId)
      const selectedReferences = (reference?.entries ?? [])
        .filter((entry) => groupId ? entry.groupId === groupId : !entry.groupId)
      const sorted = [
        ...selected.map((entry) => ({ kind: 'operation' as const, id: entry.descriptor.toolName,
          summary: boundedSummary(entry.summary), guide: entry.descriptor.description })),
        ...(!groupId ? [...groups].map(([id, group]) => ({ kind: 'group' as const, groupId: id, id: `group:${id}`,
          summary: boundedSummary(`${group.label} (${group.operationCount} operations`
            + (group.referenceCount ? `, ${group.referenceCount} references` : '') + ')'
            + (group.brief ? `. ${group.brief}` : '')),
          guide: `Open ${capabilityId} with groupId=${JSON.stringify(id)} for this group's `
            + (group.referenceCount ? 'operations and references.' : 'operations.')
            + (this.holdsDoor() && group.operationCount ? ` To work across the whole group, hand the task to `
              + `${CAPABILITY_USE_TOOL_ID} with this capabilityId and groupId.` : ''),
        })) : []),
        ...selectedReferences.map((entry) => ({ ...entry, kind: 'reference' as const })),
      ].sort((a, b) => compare(a.id, b.id))
      const guide = sorted.flatMap((entry) => {
        const parts = guideParts(entry.guide)
        return parts.map((part, index) => ({ kind: entry.kind,
          ...(entry.kind === 'group' ? { groupId: entry.groupId } : {}), id: entry.id,
          summary: boundedSummary(entry.summary), part: index + 1,
          parts: parts.length, guide: part }))
      })
      const page: typeof guide = []
      let next = cursor
      while (next < guide.length) {
        const item = guide[next]!
        const candidate = { capabilityId, ...(groupId ? { groupId } : {}),
          operations: [...page, item], nextCursor: next + 1 < guide.length ? next + 1 : null }
        if (size(candidate) > RESULT_BUDGET_BYTES) break
        page.push(item)
        next += 1
      }
      return { output: JSON.stringify({ capabilityId, ...(groupId ? { groupId } : {}), operations: page,
        nextCursor: next < guide.length ? next : null }), success: true }
    }
    if (action === 'load' || action === 'release') {
      const ids = Array.isArray(args['operationIds'])
        ? args['operationIds'].filter((id): id is string => typeof id === 'string') : []
      if (action === 'load' && ids.length === 0) {
        // A group is a selection too: all of it when it fits, else the same
        // budget refusal with the group's operations as the choices.
        if (typeof args['groupId'] !== 'string') return { output: LOAD_NEEDS_SELECTION, success: false, correctable: true }
        const group = this.groupOperationIds(args['groupId'], capabilityId)
        return this.load(group)
      }
      if (ids.length > 20) return { output: 'Select at most 20 operation IDs per call.', success: false, correctable: true }
      if (action === 'release') {
        // The door stays active: it is part of the gateway, not a loaded selection.
        const released = ids.filter((id) => id !== CAPABILITY_USE_TOOL_ID
          && !ALWAYS_AVAILABLE_SCHEDULING_TOOL_IDS.has(id))
        for (const id of released) this.active.delete(id)
        const state = this.snapshot()
        const receipt = { released, activeIds: state.activeIds, revision: state.revision }
        return { output: JSON.stringify(size(receipt) <= RESULT_BUDGET_BYTES
          ? receipt : { released, activeCount: state.activeIds.length, revision: state.revision }),
        success: true }
      }
      return this.load(ids)
    }
    return { output: 'Use list, search with query, open with capabilityId, load with operationIds or a groupId, '
      + 'or release with operationIds.', success: false, correctable: true }
  }

  /** A group's operations, inside `capabilityId` when the call named one. */
  private groupOperationIds(groupId: string, capabilityId: unknown): string[] {
    const scope = typeof capabilityId === 'string'
      ? this.capabilities.get(capabilityId) ?? [] : [...this.operations.values()]
    return scope.filter((operation) => operation.groupId === groupId)
      .map((operation) => operation.descriptor.toolName)
  }

  /** Activate known operations when the whole selection fits the schema budget. */
  private load(ids: readonly string[]): ToolCatalogResult {
    const next = new Set([...this.active, ...ids])
    const descriptors = [this.gateway, ...[...next].map((id) => this.operations.get(id)!.descriptor)]
    const requiredBytes = size(descriptors)
    const requiredTokens = descriptors.reduce((sum, item) => sum + tokens(item), 0)
    if (requiredBytes > this.budgetBytes || requiredTokens > this.budgetTokens) {
      const choices = ids.map((id) => ({ id,
        bytes: size(this.operations.get(id)!.descriptor) }))
      const refusal = { reason: 'schema_budget', requiredBytes,
        requiredTokens, budgetBytes: this.budgetBytes, budgetTokens: this.budgetTokens,
        activeIds: this.snapshot().activeIds,
        choices, advice: this.holdsDoor()
          ? `Release unneeded operations, load a smaller selection, ${DOOR_ADVICE}`
          : 'Release unneeded operations or load a smaller selection.' }
      const compact = { reason: refusal.reason, requiredBytes, requiredTokens,
        budgetBytes: this.budgetBytes, budgetTokens: this.budgetTokens,
        activeCount: this.active.size, choiceCount: ids.length, advice: refusal.advice }
      return { output: JSON.stringify(size(refusal) <= RESULT_BUDGET_BYTES
        ? refusal : compact), success: false, correctable: true }
    }
    for (const id of ids) this.active.add(id)
    const state = this.snapshot()
    const receipt = { loaded: ids, activeIds: state.activeIds,
      revision: state.revision, schemaBytes: requiredBytes, schemaTokens: requiredTokens }
    return { output: JSON.stringify(size(receipt) <= RESULT_BUDGET_BYTES
      ? receipt : { loadedCount: ids.length, activeCount: state.activeIds.length,
        revision: state.revision, schemaBytes: requiredBytes, schemaTokens: requiredTokens }),
    success: true, loaded: [...ids] }
  }
}

/** Utility/review calls that have no tool authority use this same projection shape. */
export const EMPTY_TOOL_CATALOG_SNAPSHOT: ToolCatalogSnapshot = new ToolCatalog([]).snapshot()
