import type { CatalogGuide, CatalogOperation, ToolCatalogResult } from './tool-catalog.js'

export type CatalogEntryKind = 'capability' | 'group' | 'operation' | 'reference'
export type CatalogNavigationCall =
  | { action: 'list' }
  | { action: 'open'; capabilityId: string; groupId?: string }
  | { action: 'load'; operationIds: string[] }

/** Metadata from this run's authorized catalogue, never an executable selection. */
export type CatalogSelectionEntry = {
  kind: CatalogEntryKind
  id: string
  capabilityId?: string
  groupId?: string
  summary: string
}

export type CatalogSelectionError = {
  reason: 'wrong_namespace' | 'unknown_id' | 'reference_only'
  field: 'capabilityId' | 'groupId' | 'operationIds'
  requestedId: string
  requestedIdTruncated?: true
  expectedKind: 'capability' | 'group' | 'operation'
  matches: CatalogSelectionEntry[]
  matchCount: number
  availableChildren: CatalogSelectionEntry[]
  availableCount: number
  oversizedChildCount: number
  nextCursor: number | null
  recovery: CatalogNavigationCall[]
  advice: string
  unknown?: string[]
  unknownCount?: number
  omittedCount?: number
}

type Source = { operations: readonly CatalogOperation[]; guides: readonly CatalogGuide[] }
type Field = CatalogSelectionError['field']
const bytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length
const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0
const bounded = (value: string): string => value.length > 120 ? `${value.slice(0, 117)}...` : value
export const CATALOG_RESULT_BUDGET_BYTES = 8_000

/** A fresh projection of the same membership used by open/search/load. */
const metadata = (source: Source): CatalogSelectionEntry[] => {
  const entries = new Map<string, CatalogSelectionEntry>()
  const add = (entry: CatalogSelectionEntry) => {
    entries.set(JSON.stringify([entry.kind, entry.capabilityId, entry.id]), entry)
  }
  for (const member of [...source.guides, ...source.operations]) {
    add({ kind: 'capability', id: member.capabilityId, summary: bounded(member.capabilityLabel) })
  }
  for (const entry of source.operations) {
    if (entry.groupId) add({ kind: 'group', id: `group:${entry.groupId}`,
      capabilityId: entry.capabilityId, groupId: entry.groupId,
      summary: bounded(entry.groupLabel ?? entry.groupId) })
    add({ kind: 'operation', id: entry.descriptor.toolName, capabilityId: entry.capabilityId,
      ...(entry.groupId ? { groupId: entry.groupId } : {}), summary: bounded(entry.summary) })
  }
  for (const guide of source.guides) for (const entry of guide.entries) {
    if (entry.groupId) add({ kind: 'group', id: `group:${entry.groupId}`,
      capabilityId: guide.capabilityId, groupId: entry.groupId,
      summary: bounded(entry.groupLabel ?? entry.groupId) })
    add({ kind: 'reference', id: entry.id, capabilityId: guide.capabilityId,
      ...(entry.groupId ? { groupId: entry.groupId } : {}), summary: bounded(entry.summary) })
  }
  return [...entries.values()].sort((a, b) => compare(a.id, b.id)
    || compare(a.kind, b.kind) || compare(a.capabilityId ?? '', b.capabilityId ?? ''))
}

const recoveryFor = (entry: CatalogSelectionEntry): CatalogNavigationCall =>
  entry.kind === 'operation' ? { action: 'load', operationIds: [entry.id] }
    : { action: 'open', capabilityId: entry.capabilityId ?? entry.id,
      ...(entry.groupId ? { groupId: entry.groupId } : {}) }

/** The requested names this run has no operation for, bounded for a result. */
const namesNotFound = (ids: readonly string[]) => {
  const unknown: string[] = []
  for (const id of ids) {
    if (bytes([...unknown, bounded(id)]) > 1_500) break
    unknown.push(bounded(id))
  }
  return { unknown, unknownCount: ids.length, omittedCount: ids.length - unknown.length }
}

/** What a load that found the other names says about these. */
export const unknownOperations = (ids: readonly string[]) => ids.length ? { ...namesNotFound(ids),
  unknownAdvice: 'No operation of this run has these exact names. '
    + 'Do not guess again: search for what you need, or go on without it.' } : {}

const selectionError = (all: readonly CatalogSelectionEntry[], args: Record<string, unknown>,
  field: Field, requestedId: string, referenceOnly = false, unknown: string[] = []): ToolCatalogResult => {
  const capabilityId = typeof args.capabilityId === 'string' ? args.capabilityId : undefined
  const scoped = field === 'capabilityId' || !capabilityId ? all
    : all.filter((entry) => entry.capabilityId === capabilityId)
  const matches = scoped.filter((entry) => entry.id === requestedId
    || (entry.kind === 'group' && entry.groupId === requestedId))
  const children = capabilityId && field !== 'capabilityId'
    ? scoped.filter((entry) => entry.kind !== 'capability')
    : all.filter((entry) => entry.kind === 'capability')
  const expectedKind = field === 'capabilityId' ? 'capability' : field === 'groupId' ? 'group' : 'operation'
  const error: CatalogSelectionError = {
    reason: referenceOnly ? 'reference_only' : matches.length ? 'wrong_namespace' : 'unknown_id',
    field, requestedId: bounded(requestedId),
    ...(requestedId.length > 120 ? { requestedIdTruncated: true as const } : {}), expectedKind,
    matches: [], matchCount: matches.length, availableChildren: [], availableCount: children.length,
    oversizedChildCount: 0,
    nextCursor: null, recovery: [],
    advice: 'Use the exact IDs and supported calls below; references are read with open and cannot be loaded. '
      + 'Recovery does not load or execute anything. Follow nextCursor to null for all available children.',
  }
  if (unknown.length) Object.assign(error, namesNotFound(unknown))
  // Keep complete exact IDs in actionable metadata. Never return a truncated recovery call.
  for (const entry of matches) {
    const recovery = recoveryFor(entry)
    if (bytes({ ...error, matches: [...error.matches, entry],
      recovery: [...error.recovery, recovery] }) > 4_000) break
    error.matches.push(entry)
    error.recovery.push(recovery)
  }
  if (!error.recovery.length) {
    const recovery: CatalogNavigationCall = capabilityId && field !== 'capabilityId'
      ? { action: 'open', capabilityId } : { action: 'list' }
    if (bytes({ ...error, recovery: [recovery] }) <= 4_000) error.recovery.push(recovery)
    else error.recovery.push({ action: 'list' })
  }
  let next = Number.isInteger(args.cursor) && Number(args.cursor) >= 0 ? Number(args.cursor) : 0
  while (next < children.length && error.availableChildren.length < 20) {
    const entry = children[next]!
    const candidate = { ...error, availableChildren: [...error.availableChildren, entry],
      nextCursor: next + 1 < children.length ? next + 1 : null }
    if (bytes(candidate) > CATALOG_RESULT_BUDGET_BYTES) {
      if (error.availableChildren.length) break
      error.oversizedChildCount += 1
      next += 1
      continue
    }
    error.availableChildren.push(entry)
    next += 1
  }
  error.nextCursor = next < children.length ? next : null
  return { output: JSON.stringify(error), success: false, correctable: true, selectionError: error }
}

/** Validate structural namespaces only, without activating schemas or interpreting a message. */
export const validateCatalogNavigation = (source: Source,
  args: Record<string, unknown>): ToolCatalogResult | null => {
  const action = args.action
  if (!['open', 'search', 'load', 'release'].includes(String(action))) return null
  const ids = Array.isArray(args.operationIds)
    ? args.operationIds.filter((id): id is string => typeof id === 'string') : []
  // Explicit operation IDs retain the existing precedence over capability/group fields.
  if ((action === 'load' || action === 'release') && ids.length) {
    const admitted = new Set(source.operations.map((entry) => entry.descriptor.toolName))
    const unknown = ids.filter((id) => !admitted.has(id))
    // One wrong name does not cost the others: the load activates them and names the wrong one.
    if (action === 'load' && unknown.length < ids.length) return null
    return unknown.length ? selectionError(metadata(source), { ...args, capabilityId: undefined },
      'operationIds', unknown[0]!, false, unknown) : null
  }
  if (action === 'release') return null
  const all = metadata(source)
  if (typeof args.capabilityId === 'string' && (args.capabilityId.length > 0 || action === 'open')
    && !all.some((entry) => entry.kind === 'capability' && entry.id === args.capabilityId)) {
    return selectionError(all, args, 'capabilityId', args.capabilityId)
  }
  if (typeof args.groupId !== 'string') return null
  const groups = all.filter((entry) => entry.kind === 'group'
    && (!args.capabilityId || entry.capabilityId === args.capabilityId))
  if (!groups.some((entry) => entry.groupId === args.groupId)) {
    return selectionError(all, args, 'groupId', args.groupId)
  }
  if (action === 'load' && !source.operations.some((entry) => entry.groupId === args.groupId
    && (!args.capabilityId || entry.capabilityId === args.capabilityId))) {
    return selectionError(all, args, 'groupId', args.groupId, true)
  }
  return null
}
