import type { ToolSchemaDescriptor } from './inference/types.js'

/** A callable operation already filtered by the caller's authorization policy. */
export type CatalogOperation = {
  capabilityId: string
  capabilityLabel: string
  capabilityBrief: string
  descriptor: ToolSchemaDescriptor
  summary: string
  groupId?: string
  groupLabel?: string
  /** One of the capability's opening set, in the order given (`BuiltinToolDefinition.opening`). */
  opening?: boolean
}

/** What a set of descriptors costs against the catalog budget. */
export type CatalogSize = { bytes: number; tokens: number }

/** Discoverable reference data needed to select a capability, never callable authority. */
export type CatalogGuide = {
  capabilityId: string
  capabilityLabel: string
  capabilityBrief: string
  entries: Array<{ id: string; summary: string; guide: string }>
}

/**
 * What one `tool_catalog` call answered. `loaded` names the operations a
 * successful `load` made active — a group load's included — so a caller
 * records what entered the context from the catalog's own answer, not from
 * the model's arguments.
 */
export type ToolCatalogResult = { output: string; success: boolean; loaded?: string[] }

export type ToolCatalogSnapshot = {
  revision: string
  activeIds: string[]
  descriptors: ToolSchemaDescriptor[]
  instructions: string
  schemaBytes: number
  schemaTokens: number
}

export const TOOL_CATALOG_NAME = 'tool_catalog'
export const DEFAULT_CATALOG_SCHEMA_BUDGET_BYTES = 24_000
export const DEFAULT_CATALOG_SCHEMA_BUDGET_TOKENS = 6_000

const compare = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0
const size = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length
const RESULT_BUDGET_BYTES = 8_000
const LOAD_NEEDS_SELECTION = 'Name what to load: operationIds from a capability guide, '
  + 'or a groupId to load that whole group.'
const UNKNOWN_GROUP = 'Unknown or unavailable operation group. Open the capability first.'
/** Rule 1 of the sticky set: a preload never costs a second miss (docs/standards/run-preparation.md). */
const PINNED_RELEASE_REFUSED = 'preloaded for this run; release what you loaded yourself'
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

const gateway = (briefs: string): ToolSchemaDescriptor => ({
  toolName: TOOL_CATALOG_NAME,
  description: 'Discover and load only the operations needed for the current task. '
    + 'Load operation IDs you already know directly; open a capability only to find them. '
    + 'Before saying a task is unavailable, list and open relevant capabilities. '
    + 'Loading grants no access. Available capabilities:\n' + briefs,
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'open', 'load', 'release'] },
      capabilityId: { type: 'string', description: 'Exact capability ID from this directory.' },
      groupId: { type: 'string', description: 'Exact operation group ID from a capability guide. '
        + 'load with a groupId and no operationIds loads that whole group when it fits.' },
      operationIds: { type: 'array', items: { type: 'string' },
        description: 'Exact operation IDs from a capability guide.' },
      cursor: { type: 'integer', minimum: 0,
        description: 'Next index from a paginated list or guide.' },
      server: { type: 'string', description: 'Reviewed local program to inspect when opening local-computers.' },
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
  private readonly gateway: ToolSchemaDescriptor
  private readonly active = new Set<string>()
  /** Ids the run's seed admitted: released only at a conversation boundary, never by the model. */
  private readonly pinned = new Set<string>()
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
    const briefs = [...new Set([...this.capabilities.keys(), ...this.guides.keys()])]
      .sort(compare)
      .map((id) => {
        const entry = this.capabilities.get(id)?.[0] ?? this.guides.get(id)
        return `${id}: ${boundedSummary(entry!.capabilityBrief)}`
      })
      .join('\n')
    this.gateway = gateway(briefs)
    this.availabilityRevision = fingerprint({ gateway: this.gateway,
      operations: [...this.operations.values()], guides })
    if (size(this.gateway) > this.budgetBytes || tokens(this.gateway) > this.budgetTokens) {
      throw new Error('Capability briefs exceed the catalog context budget.')
    }
  }

  snapshot(): ToolCatalogSnapshot {
    const activeIds = [...this.active].sort(compare)
    const descriptors = [
      ...(this.operations.size || this.guides.size ? [this.gateway] : []),
      ...activeIds.map((id) => this.operations.get(id)!.descriptor),
    ]
    return {
      revision: `${this.availabilityRevision}:${fingerprint(activeIds)}`, activeIds, descriptors,
      instructions: this.operations.size || this.guides.size ? this.gateway.description : '',
      schemaBytes: size(descriptors),
      schemaTokens: descriptors.reduce((sum, descriptor) => sum + tokens(descriptor), 0),
    }
  }

  hasOperation(id: string): boolean { return this.operations.has(id) }
  isActive(id: string): boolean { return this.active.has(id) }
  isPinned(id: string): boolean { return this.pinned.has(id) }

  /** The budget every load is held to. */
  budget(): CatalogSize { return { bytes: this.budgetBytes, tokens: this.budgetTokens } }

  /** What the gateway plus these operations' schemas would cost; an unknown id costs nothing. */
  sizeOf(ids: readonly string[]): CatalogSize {
    const descriptors = [this.gateway, ...ids.flatMap((id) => this.operations.get(id)?.descriptor ?? [])]
    return { bytes: size(descriptors), tokens: descriptors.reduce((sum, item) => sum + tokens(item), 0) }
  }

  /** Every operation this catalog holds, in registration order. */
  operationIds(): string[] { return [...this.operations.keys()] }

  /** A capability's opening set, in the order its definitions declare it. */
  openingSet(capabilityId: string): string[] {
    return (this.capabilities.get(capabilityId) ?? [])
      .filter((operation) => operation.opening)
      .map((operation) => operation.descriptor.toolName)
  }

  /**
   * Seed the run's active set before its first call: the ids replace whatever
   * was active and are pinned for the run. The caller sized them
   * (`seedToolCatalog`); a seed is never refused here.
   */
  seed(ids: readonly string[]): void {
    this.active.clear()
    this.pinned.clear()
    for (const id of ids) {
      if (!this.operations.has(id)) continue
      this.active.add(id)
      this.pinned.add(id)
    }
  }

  /** A capability's label, as a progress line may show it; null for an id this catalog lacks. */
  capabilityLabel(capabilityId: string): string | null {
    return (this.capabilities.get(capabilityId)?.[0] ?? this.guides.get(capabilityId))?.capabilityLabel ?? null
  }

  /** The capability an operation belongs to; null when this catalog does not hold it. */
  operationCapabilityId(operationId: string): string | null {
    return this.operations.get(operationId)?.capabilityId ?? null
  }

  /** Add a freshly inspected provider catalog to this run's existing projection. */
  addOperations(operations: readonly CatalogOperation[]): void {
    for (const operation of operations) {
      const id = operation.descriptor.toolName
      if (id === TOOL_CATALOG_NAME || !operation.capabilityId || !operation.summary
        || !operation.capabilityBrief) throw new Error(`Incomplete catalog membership: ${id}`)
      const previous = this.operations.get(id)
      if (previous && JSON.stringify(previous) !== JSON.stringify(operation)) {
        throw new Error(`Catalog operation changed within a run: ${id}`)
      }
      if (previous) continue
      this.operations.set(id, operation)
      this.capabilities.set(operation.capabilityId, [
        ...(this.capabilities.get(operation.capabilityId) ?? []), operation,
      ])
    }
    this.refreshRevision()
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
    this.availabilityRevision = fingerprint({ gateway: this.gateway,
      operations: [...this.operations.values()], guides: [...this.guides.values()] })
  }

  /**
   * A resume rechecks availability by constructing a fresh catalog first. A
   * run's crash resume restores with `pinned`: its set held the run's seed,
   * which the model may not release. A session that rebuilds its catalog on
   * every call (voice) restores unpinned, so the model keeps releasing what
   * it loaded itself.
   */
  restore(ids: readonly string[], options: { pinned?: boolean } = {}): void {
    this.active.clear()
    this.pinned.clear()
    for (const id of ids) {
      if (!this.operations.has(id)) continue
      const next = [...this.active, id].map((name) => this.operations.get(name)!.descriptor)
      if (size([this.gateway, ...next]) <= this.budgetBytes
        && [this.gateway, ...next].reduce((sum, item) => sum + tokens(item), 0)
          <= this.budgetTokens) {
        this.active.add(id)
        if (options.pinned) this.pinned.add(id)
      }
    }
  }

  execute(args: Record<string, unknown>): ToolCatalogResult {
    const action = args['action']
    const capabilityId = args['capabilityId']
    const cursor = Number.isInteger(args['cursor']) && Number(args['cursor']) >= 0
      ? Number(args['cursor']) : 0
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
        return { output: 'Unknown or unavailable capability. List capabilities first.', success: false }
      }
      const groupId = typeof args['groupId'] === 'string' ? args['groupId'] : null
      const groups = new Map<string, { label: string; count: number }>()
      for (const entry of entries) {
        if (!entry.groupId) continue
        const group = groups.get(entry.groupId)
        groups.set(entry.groupId, { label: entry.groupLabel ?? entry.groupId,
          count: (group?.count ?? 0) + 1 })
      }
      if (groupId && !groups.has(groupId)) {
        return { output: UNKNOWN_GROUP, success: false }
      }
      const selected = groupId ? entries.filter((entry) => entry.groupId === groupId)
        : entries.filter((entry) => !entry.groupId)
      const sorted = [
        ...selected.map((entry) => ({ id: entry.descriptor.toolName,
          summary: boundedSummary(entry.summary), guide: entry.descriptor.description })),
        ...(!groupId ? [...groups].map(([id, group]) => ({ id: `group:${id}`,
          summary: `${group.label} (${group.count} operations)`,
          guide: `Open ${capabilityId} with groupId=${JSON.stringify(id)} for this group's operations.`,
        })) : []),
        ...(!groupId ? reference?.entries ?? [] : []),
      ].sort((a, b) => compare(a.id, b.id))
      const guide = sorted.flatMap((entry) => {
        const parts = guideParts(entry.guide)
        return parts.map((part, index) => ({ id: entry.id,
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
        if (typeof args['groupId'] !== 'string') return { output: LOAD_NEEDS_SELECTION, success: false }
        const group = this.groupOperationIds(args['groupId'], capabilityId)
        return group.length ? this.load(group) : { output: UNKNOWN_GROUP, success: false }
      }
      if (ids.length > 20) return { output: 'Select at most 20 operation IDs per call.', success: false }
      const unknown = ids.filter((id) => !this.operations.has(id))
      if (unknown.length) {
        const shown: string[] = []
        for (const id of unknown) {
          const label = id.length > 120 ? `${id.slice(0, 117)}...` : id
          if (size({ unknown: [...shown, label], unknownCount: unknown.length,
            omittedCount: unknown.length - shown.length - 1 }) > RESULT_BUDGET_BYTES) break
          shown.push(label)
        }
        return { output: JSON.stringify({ unknown: shown, unknownCount: unknown.length,
          omittedCount: unknown.length - shown.length }), success: false }
      }
      if (action === 'release') {
        const pinned = ids.filter((id) => this.pinned.has(id))
        if (pinned.length) {
          return { output: JSON.stringify({ refused: pinned, reason: PINNED_RELEASE_REFUSED,
            activeIds: this.snapshot().activeIds }), success: false }
        }
        for (const id of ids) this.active.delete(id)
        const state = this.snapshot()
        const receipt = { released: ids, activeIds: state.activeIds, revision: state.revision }
        return { output: JSON.stringify(size(receipt) <= RESULT_BUDGET_BYTES
          ? receipt : { released: ids, activeCount: state.activeIds.length, revision: state.revision }),
        success: true }
      }
      return this.load(ids)
    }
    return { output: 'Use list, open with capabilityId, load with operationIds or a groupId, '
      + 'or release with operationIds.', success: false }
  }

  /** A group's operations, inside `capabilityId` when the call named one. */
  groupOperationIds(groupId: string, capabilityId?: unknown): string[] {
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
      // The pinned ids are named so the model knows what it cannot release.
      const state = this.snapshot()
      const preloadedIds = state.activeIds.filter((id) => this.pinned.has(id))
      const refusal = { reason: 'schema_budget', requiredBytes,
        requiredTokens, budgetBytes: this.budgetBytes, budgetTokens: this.budgetTokens,
        activeIds: state.activeIds, ...(preloadedIds.length ? { preloadedIds } : {}),
        choices, advice: 'Release unneeded operations you loaded yourself, or load a smaller selection.' }
      const compact = { reason: refusal.reason, requiredBytes, requiredTokens,
        budgetBytes: this.budgetBytes, budgetTokens: this.budgetTokens,
        activeCount: this.active.size, preloadedCount: preloadedIds.length,
        choiceCount: ids.length, advice: refusal.advice }
      return { output: JSON.stringify(size(refusal) <= RESULT_BUDGET_BYTES
        ? refusal : compact), success: false }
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
