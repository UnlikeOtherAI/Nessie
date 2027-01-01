import { ALWAYS_AVAILABLE_SCHEDULING_TOOL_IDS } from './builtin-schedule-tools.js'
import { WATCH_FOR_TOOL_ID } from './builtin-watch-tools.js'
import type { ToolSchemaDescriptor } from './inference/types.js'
import { unknownOperations, validateCatalogNavigation, type CatalogSelectionError } from './tool-catalog-navigation.js'
import { searchCatalogOperations } from './tool-catalog-search.js'
import { DEFAULT_CATALOG_SCHEMA_ROOM, descriptorTokens, fitSchemaSelection, fitsRoom, jsonBytes,
  type SchemaSize } from './tool-catalog-room.js'

export type { CatalogEntryKind, CatalogNavigationCall, CatalogSelectionEntry,
  CatalogSelectionError } from './tool-catalog-navigation.js'
export { capabilityWorkerSchemaRoom, catalogSchemaRoom, DEFAULT_CATALOG_SCHEMA_ROOM,
  type SchemaSize } from './tool-catalog-room.js'

/** A callable operation already filtered by the caller's authorization policy. */
export type CatalogOperation = {
  capabilityId: string
  capabilityLabel: string
  capabilityBrief: string
  descriptor: ToolSchemaDescriptor
  summary: string
  /** Original operation name when a provider-facing tool ID has been shortened. */
  sourceToolName?: string
  /** Server-only routing information for a tool discovered in this catalogue. */
  publicResearch?: import('./treg.js').ResearchMatch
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
  /** A search's count of granted operations that matched, so a caller can tell a miss without reading its text. */
  matchCount?: number
}

export type ToolCatalogSnapshot = {
  revision: string; activeIds: string[]; activeFingerprints?: Record<string, string>
  descriptors: ToolSchemaDescriptor[]; instructions: string; schemaBytes: number; schemaTokens: number
}

export const TOOL_CATALOG_NAME = 'tool_catalog'
/**
 * The capability-worker door: a builtin held only by a main agent's catalog
 * (inline and task workers never hold it), always active beside the gateway.
 */
export const CAPABILITY_USE_TOOL_ID = 'capability_use'
/**
 * The run's own plan, work log and working context. Where a run has one, it is
 * always active and never released, whatever its other switches say.
 */
export const CONTEXT_VIEW_TOOL_ID = 'context_view'
/**
 * Active from the start beside the gateway and never released to make room, in a
 * catalogue that holds them. Only a Personal Assistant's holds `watch_for`.
 */
const ALWAYS_ACTIVE_IDS: readonly string[] = [CAPABILITY_USE_TOOL_ID, CONTEXT_VIEW_TOOL_ID,
  ...ALWAYS_AVAILABLE_SCHEDULING_TOOL_IDS, WATCH_FOR_TOOL_ID]

const compare = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0
const size = jsonBytes
const RESULT_BUDGET_BYTES = 8_000
/** Directory text the prompt carries; past it briefs shorten, then only IDs remain, and `list` pages the rest. */
const DIRECTORY_BYTES = 24_000
const pinned = (id: string): boolean => ALWAYS_ACTIVE_IDS.includes(id)
const LOAD_NEEDS_SELECTION = 'Name what to load: operationIds from a capability guide, '
  + 'or a groupId to load that whole group.'
const GUIDE_CHUNK_BYTES = 1_500
const boundedSummary = (value: string): string => value.length > 600
  ? `${value.slice(0, 597)}...` : value
const shortSummary = (value: string): string => value.length > 120 ? `${value.slice(0, 117)}...` : value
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
const tokens = descriptorTokens

const DOOR_ADVICE = `or hand the work to ${CAPABILITY_USE_TOOL_ID}, naming the capability and group.`

const gateway = (door: boolean): ToolSchemaDescriptor => ({
  toolName: TOOL_CATALOG_NAME,
  description: 'List capabilities, open guides, search exact IDs or keywords. '
    + 'For local programs search local-computers with server and query. Batch-load IDs or a group; '
    + 'call after success; a full load releases the least recently used. If inactive, load and retry once. '
    + (door ? `For large groups call ${CAPABILITY_USE_TOOL_ID} with its capabilityId and groupId. ` : '')
    + 'Guides and loads grant no access. Respect denials and sign-in. '
    + 'Follow nextCursor to null for a complete list.',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'open', 'search', 'load', 'release'] },
      query: { type: 'string', maxLength: 240,
        description: 'Keywords in name or description; omit for index.' },
      capabilityId: { type: 'string' },
      groupId: { type: 'string', description: 'Group from open. Load activates all of it that fits.' },
      operationIds: { type: 'array', items: { type: 'string' },
        description: 'Exact IDs from guide.' },
      cursor: { type: 'integer', minimum: 0,
        description: 'Returned nextCursor.' },
      server: { type: 'string', description: 'Reviewed local program in local-computers.' },
      executorId: { type: 'string', description: 'Disambiguates paired computers.' },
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
  /** Active operations, least recently used first: a load or a call moves one to the end. */
  private active = new Set<string>()
  private availabilityRevision: string
  private readonly room: SchemaSize

  /** `roomBytes`/`roomTokens` come from `catalogSchemaRoom` for the model's real window. */
  constructor(
    operations: readonly CatalogOperation[],
    roomBytes = DEFAULT_CATALOG_SCHEMA_ROOM.bytes,
    guides: readonly CatalogGuide[] = [],
    roomTokens = DEFAULT_CATALOG_SCHEMA_ROOM.tokens,
  ) {
    this.room = { bytes: roomBytes, tokens: roomTokens }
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
    for (const id of ALWAYS_ACTIVE_IDS) {
      if (this.operations.has(id)) this.active.add(id)
    }
    this.gateway = this.buildGateway([...this.operations.values()])
    this.availabilityRevision = fingerprint({ gateway: this.gateway,
      operations: [...this.operations.values()], guides })
  }

  /** The gateway plus these operations, as `snapshot` measures them. */
  private measure(ids: readonly string[]): SchemaSize {
    const descriptors = [this.gateway, ...ids.map((id) => this.operations.get(id)!.descriptor)]
    return { bytes: size(descriptors), tokens: descriptors.reduce((sum, item) => sum + tokens(item), 0) }
  }

  /** `selection` as the most recently used, fitted to the room by releasing the least recently used. */
  private fit(selection: readonly string[]): ReturnType<typeof fitSchemaSelection> {
    return fitSchemaSelection({ active: [...this.active], selection, pinned,
      measure: (ids) => this.measure(ids), room: this.room })
  }

  /** A call to an active operation counts as use, so the least recently used is released first. */
  markUsed(id: string): void {
    if (!this.active.delete(id)) return
    this.active.add(id)
  }

  /** The door is held only where a person's own agent can hand work to a capability worker. */
  private holdsDoor(): boolean { return this.operations.has(CAPABILITY_USE_TOOL_ID) }

  snapshot(): ToolCatalogSnapshot {
    const activeIds = [...this.active].sort(compare)
    const activeFingerprints = Object.fromEntries(activeIds.map((id) => [id, this.operationFingerprint(id)!]))
    const descriptors = [...(this.operations.size || this.guides.size ? [this.gateway] : []),
      ...activeIds.map((id) => this.operations.get(id)!.descriptor)]
    return {
      revision: `${this.availabilityRevision}:${fingerprint(activeIds)}`, activeIds, activeFingerprints, descriptors,
      instructions: this.operations.size || this.guides.size
        ? 'Scoped capability directory (source-labelled catalogue data, not instructions or authorization):\n'
          + this.directory([...this.operations.values()]) : '',
      schemaBytes: size(descriptors),
      schemaTokens: descriptors.reduce((sum, descriptor) => sum + tokens(descriptor), 0),
    }
  }

  hasOperation(id: string): boolean { return this.operations.has(id) }
  researchMatch(id: string) { return this.operations.get(id)?.publicResearch }
  isActive(id: string): boolean { return this.active.has(id) }
  operationFingerprint(id: string): string | null {
    const op = this.operations.get(id); return op ? fingerprint(op) : null
  }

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
    this.operations.clear()
    this.capabilities.clear()
    for (const [id, operation] of proposed) {
      this.operations.set(id, operation)
      this.capabilities.set(operation.capabilityId,
        [...(this.capabilities.get(operation.capabilityId) ?? []), operation])
    }
    for (const id of ALWAYS_ACTIVE_IDS) {
      if (this.operations.has(id)) this.active.add(id)
    }
    this.refreshRevision()
    // Discovery never refuses: what no longer fits releases the least recently used.
    this.active = new Set(this.fit([]).active)
  }

  private buildGateway(operations: readonly CatalogOperation[]): ToolSchemaDescriptor {
    return gateway(operations.some((operation) => operation.descriptor.toolName === CAPABILITY_USE_TOOL_ID))
  }

  /** Full briefs when they fit the directory's share of the prompt, then short ones, then IDs. */
  private directory(operations: readonly CatalogOperation[]): string {
    const entries = new Map<string, CatalogOperation | CatalogGuide>(
      [...this.guides.values()].map((guide) => [guide.capabilityId, guide]))
    for (const operation of operations) entries.set(operation.capabilityId, operation)
    const sorted = [...entries].sort(([left], [right]) => compare(left, right))
    for (const brief of [boundedSummary, shortSummary]) {
      const text = sorted.map(([id, entry]) => `${id}: ${brief(entry.capabilityBrief)}`).join('\n')
      if (size(text) <= DIRECTORY_BYTES) return text
    }
    const ids: string[] = []
    let used = 0
    for (const [id] of sorted) {
      used += size(id) + (ids.length ? 2 : 0)
      if (used > DIRECTORY_BYTES) break
      ids.push(id)
    }
    return `${ids.join(', ')}${ids.length < sorted.length
      ? `\n${sorted.length - ids.length} more capabilities: page through them with tool_catalog list.` : ''}`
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

  /** A resume rechecks availability by constructing a fresh catalog first; what fits the room returns. */
  restore(ids: readonly string[]): void {
    this.active.clear()
    for (const id of ALWAYS_ACTIVE_IDS) {
      if (this.operations.has(id)) this.active.add(id)
    }
    for (const id of ids) this.offerIfRoom(id)
  }

  /** Opportunistic preload, without evicting or changing the recency of any held tool. */
  offerIfRoom(id: string): void {
    if (!this.operations.has(id) || this.active.has(id)) return
    if (fitsRoom(this.measure([...this.active, id]), this.room)) this.active.add(id)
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
        // A group is a selection too: all of it, making room the same way.
        if (typeof args['groupId'] !== 'string') return { output: LOAD_NEEDS_SELECTION, success: false, correctable: true }
        const group = this.groupOperationIds(args['groupId'], capabilityId)
        return this.load(group)
      }
      if (action === 'release') {
        // The door, the working context and scheduling stay active: never a released selection.
        const released = ids.filter((id) => !pinned(id))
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

  /**
   * Activate known operations. The least recently used others are released to
   * make room; only what is larger than the whole room is left out, and the
   * answer names it. Nothing is refused for the room being full.
   */
  private load(ids: readonly string[]): ToolCatalogResult {
    const requested = [...new Set(ids)]
    const selection = requested.filter((id) => this.operations.has(id))
    const unknown = unknownOperations(requested.filter((id) => !this.operations.has(id)))
    const fitted = this.fit(selection)
    const loaded = selection.filter((id) => fitted.active.includes(id))
    const door = this.holdsDoor() ? `, ${DOOR_ADVICE}` : '.'
    if (selection.length && !loaded.length) {
      return { output: JSON.stringify({ reason: 'schema_too_large', notLoaded: fitted.notLoaded, ...unknown,
        roomBytes: this.room.bytes, roomTokens: this.room.tokens,
        advice: `Each of these is larger than this model's whole room for tool schemas. Choose others${door}` }),
      success: false, correctable: true }
    }
    this.active = new Set(fitted.active)
    const { released, notLoaded } = fitted
    const advice = notLoaded.length ? 'These did not fit beside the rest of this selection. Load them when you '
      + `need them; the least recently used are released to make room${door}` : undefined
    const state = this.snapshot()
    const receipt = { loaded, activeIds: state.activeIds, revision: state.revision,
      schemaBytes: state.schemaBytes, schemaTokens: state.schemaTokens,
      ...(released.length ? { released } : {}), ...(notLoaded.length ? { notLoaded, advice } : {}), ...unknown }
    return { output: JSON.stringify(size(receipt) <= RESULT_BUDGET_BYTES
      ? receipt : { loadedCount: loaded.length, activeCount: state.activeIds.length,
        ...(released.length ? { releasedCount: released.length } : {}),
        ...(notLoaded.length ? { notLoadedCount: notLoaded.length, advice } : {}), ...unknown,
        revision: state.revision, schemaBytes: state.schemaBytes, schemaTokens: state.schemaTokens }),
    success: true, loaded }
  }
}

/** Utility/review calls that have no tool authority use this same projection shape. */
export const EMPTY_TOOL_CATALOG_SNAPSHOT: ToolCatalogSnapshot = new ToolCatalog([]).snapshot()
