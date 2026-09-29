import { seedToolSet, shrinkToolSet, type ToolSetBudget } from '@deep/agent'
import type { PreloadReceipt, PreloadSource } from '@nessie/schemas'

import type { ToolCatalog } from './tool-catalog.js'

/**
 * The seed API: one function that fixes a run's tool set before its first
 * model call, over deep.agent's sticky-set rules (docs/standards/run-preparation.md).
 * Inputs are ids, never text; a group resolves as `load` does; provenance is
 * kept per id. The sticky request restores within the whole catalog budget,
 * every other request fills what is left up to the half budget, in request
 * order, and the whole catalog is seeded first when all of it fits that half.
 */

/** Preloads take at most this share of the catalog budget; the other half stays for the model's own loads. */
export const PRELOAD_BUDGET_SHARE = 0.5
/** Twelve operations: the most a seed admits beyond a restored set. */
export const PRELOAD_MAX_OPERATIONS = 12

export type PreloadRequest = {
  ids: readonly string[]
  source: PreloadSource
  /** Which capability a Jev pick came from, at what probability. */
  detail?: { capabilityId: string; probability: number }
}

export type PreloadBudget = { bytes?: number; tokens?: number; maxOperations?: number }

export type SeedOptions = {
  budget?: PreloadBudget
  /**
   * The product's disclosure check, asked of every id from every source, the
   * whole small catalog included: false is a `disclosure` drop. Structural —
   * a preload is visibility, and never changes who may read the reply.
   */
  admit?: (id: string) => boolean
}

const GROUP_PREFIX = 'group:'

/** The half budget a seed fills, from the catalog's own. */
export const preloadBudgetOf = (catalog: ToolCatalog, budget: PreloadBudget = {}): ToolSetBudget => {
  const full = catalog.budget()
  return {
    bytes: budget.bytes ?? Math.floor(full.bytes * PRELOAD_BUDGET_SHARE),
    maxOperations: budget.maxOperations ?? PRELOAD_MAX_OPERATIONS,
    tokens: budget.tokens ?? Math.floor(full.tokens * PRELOAD_BUDGET_SHARE),
  }
}

/** `group:<id>` entries become the group's operations; everything else is an id as given. */
const resolveIds = (catalog: ToolCatalog, ids: readonly string[]): string[] =>
  ids.flatMap((id) => id.startsWith(GROUP_PREFIX) ? catalog.groupOperationIds(id.slice(GROUP_PREFIX.length)) : [id])

/** The capabilities these operations belong to, labelled, in first-seen order. */
const capabilitiesOf = (catalog: ToolCatalog, ids: readonly string[]): PreloadReceipt['capabilities'] => {
  const seen = new Map<string, string>()
  for (const id of ids) {
    const capabilityId = catalog.operationCapabilityId(id)
    if (!capabilityId || seen.has(capabilityId)) continue
    seen.set(capabilityId, catalog.capabilityLabel(capabilityId) ?? capabilityId)
  }
  return [...seen].map(([id, label]) => ({ id, label }))
}

const within = (catalog: ToolCatalog, ids: readonly string[], budget: ToolSetBudget): boolean => {
  const cost = catalog.sizeOf(ids)
  return cost.bytes <= budget.bytes && cost.tokens <= budget.tokens
    && (budget.maxOperations === undefined || ids.length <= budget.maxOperations)
}

/**
 * Seed the catalog. A catalog that already holds active ids (a crash restore)
 * is left as it is and the receipt says what it holds. The receipt is the
 * `tools` block of the preparation record.
 */
export const seedToolCatalog = (
  catalog: ToolCatalog,
  requests: readonly PreloadRequest[],
  options: SeedOptions = {},
): PreloadReceipt => {
  const before = catalog.snapshot()
  if (before.activeIds.length > 0) {
    return {
      bySource: {}, capabilities: capabilitiesOf(catalog, before.activeIds), dropped: [],
      revision: before.revision, seeded: before.activeIds, shrunk: [],
    }
  }
  const seedBudget = preloadBudgetOf(catalog, options.budget)
  const everything = catalog.operationIds()
  // The whole small catalog: every operation active from the start when all
  // of it fits the half budget, so a two-operation run never asks the gateway.
  const whole: PreloadRequest[] = everything.length > 0 && within(catalog, everything, seedBudget)
    ? [{ ids: everything, source: 'catalog' }] : []
  // A refused id is recorded once, under the first source that asked for it.
  const refused: PreloadReceipt['dropped'] = []
  const refusedIds = new Set<string>()
  const admitted = (request: PreloadRequest): string[] => resolveIds(catalog, request.ids).filter((id) => {
    if (!options.admit || options.admit(id)) return true
    if (!refusedIds.has(id)) {
      refusedIds.add(id)
      refused.push({ id, reason: 'disclosure', source: request.source })
    }
    return false
  })
  const seeded = seedToolSet({
    current: new Set(),
    fullBudget: catalog.budget(),
    known: (id) => catalog.hasOperation(id),
    requests: [...whole, ...requests].map((request) => ({
      ids: admitted(request),
      restore: request.source === 'sticky',
      source: request.source,
    })),
    seedBudget,
    sizeOf: (ids) => catalog.sizeOf(ids),
  })
  catalog.seed(seeded.ids)
  const bySource: PreloadReceipt['bySource'] = {}
  for (const [source, ids] of Object.entries(seeded.bySource)) bySource[source as PreloadSource] = ids
  return {
    bySource,
    capabilities: capabilitiesOf(catalog, seeded.ids),
    dropped: [
      ...seeded.dropped.map((drop) => ({ id: drop.id, reason: drop.reason, source: drop.source as PreloadSource })),
      ...refused,
    ],
    revision: catalog.snapshot().revision,
    seeded: seeded.ids,
    shrunk: [],
  }
}

/**
 * Shrink a restored sticky set at a conversation boundary (Rule 3): every id
 * with no call since the watermark goes first, then, while the set alone
 * still exceeds the half budget, the least recently called. Pure: the caller
 * seeds what is kept.
 */
export const shrinkStickySet = (
  catalog: ToolCatalog,
  input: {
    ids: readonly string[]
    /** Epoch ms of each id's last call in this conversation; absent = never. */
    lastCalledAt: ReadonlyMap<string, number>
    /** The watermark: the previous cut, never the job's clock. */
    since: number
    /** Ids never dropped whatever their recency. */
    never?: ReadonlySet<string>
    budget?: PreloadBudget
  },
): { kept: string[]; dropped: string[] } => shrinkToolSet({
  budget: preloadBudgetOf(catalog, input.budget),
  ids: input.ids,
  lastCalledAt: input.lastCalledAt,
  never: input.never ?? new Set(),
  since: input.since,
  sizeOf: (ids) => catalog.sizeOf(ids),
})
