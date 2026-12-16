import {
  isDevModelRowComplete,
  type DevModelPreferenceRow,
  type DevModelPreferencesResponse,
} from '@nessie/schemas/dev-model-preferences'

export const extractConflictView = (error: unknown): DevModelPreferencesResponse | null => {
  if (!error || typeof error !== 'object') return null
  const err = error as {
    status?: number
    details?: { current?: DevModelPreferencesResponse }
    body?: { error?: { details?: { current?: DevModelPreferencesResponse }; current?: DevModelPreferencesResponse } }
  }
  if (err.status !== 409) return null
  return err.details?.current ?? err.body?.error?.details?.current ?? err.body?.error?.current ?? null
}

/**
 * Merges server-committed rows with any local incomplete draft rows so saving
 * one row never wipes another unfinished draft row still being filled in.
 */
export const mergeServerRowsWithDrafts = (
  serverRows: readonly DevModelPreferenceRow[],
  currentRows: readonly DevModelPreferenceRow[],
): DevModelPreferenceRow[] => {
  const serverIds = new Set(serverRows.map((row) => row.id))
  const preservedDrafts = currentRows.filter(
    (row) => !serverIds.has(row.id) && !isDevModelRowComplete(row),
  )
  return preservedDrafts.length > 0 ? [...serverRows, ...preservedDrafts] : [...serverRows]
}

const EDITABLE_ROW_FIELDS = [
  'modelSlug',
  'workTypeKey',
  'workTypeCustom',
  'effort',
  'maxEffort',
  'notes',
] as const

const applyLocalFieldDiff = (
  base: DevModelPreferenceRow,
  local: DevModelPreferenceRow,
  server: DevModelPreferenceRow,
): { row: DevModelPreferenceRow; changed: boolean } => {
  let changed = false
  const next: DevModelPreferenceRow = { ...server }
  for (const field of EDITABLE_ROW_FIELDS) {
    if (local[field] !== base[field]) {
      if (field === 'modelSlug') next.modelSlug = local.modelSlug
      else if (field === 'workTypeKey') next.workTypeKey = local.workTypeKey
      else if (field === 'workTypeCustom') next.workTypeCustom = local.workTypeCustom
      else if (field === 'effort') next.effort = local.effort
      else if (field === 'maxEffort') next.maxEffort = local.maxEffort
      else if (field === 'notes') next.notes = local.notes
      changed = true
    }
  }
  return { row: next, changed }
}

/**
 * Rebases a person's unsaved table edits (relative to `baseRows`) onto fresher
 * `serverRows` by row ID so concurrent changes from another teammate are kept
 * rather than overwritten by a stale whole-table snapshot.
 */
export const rebaseDevModelRows = (
  baseRows: readonly DevModelPreferenceRow[],
  localRows: readonly DevModelPreferenceRow[],
  serverRows: readonly DevModelPreferenceRow[],
): { rows: DevModelPreferenceRow[]; hasChanges: boolean } => {
  const baseById = new Map(baseRows.map((row) => [row.id, row]))
  const localComplete = localRows.filter(isDevModelRowComplete)
  const localById = new Map(localComplete.map((row) => [row.id, row]))
  const serverIds = new Set(serverRows.map((row) => row.id))

  const deletedIds = new Set<string>()
  for (const row of baseRows) {
    if (!localById.has(row.id)) deletedIds.add(row.id)
  }

  let hasChanges = false
  const surviving: DevModelPreferenceRow[] = []
  for (const serverRow of serverRows) {
    if (deletedIds.has(serverRow.id)) {
      hasChanges = true
      continue
    }
    const baseRow = baseById.get(serverRow.id)
    const localRow = localById.get(serverRow.id)
    if (baseRow && localRow) {
      const merged = applyLocalFieldDiff(baseRow, localRow, serverRow)
      if (merged.changed) hasChanges = true
      surviving.push(merged.row)
    } else {
      surviving.push(serverRow)
    }
  }

  // Reorder surviving base rows only when the person actually reordered them.
  const baseSurvivingOrder = baseRows
    .map((r) => r.id)
    .filter((id) => localById.has(id) && serverIds.has(id))
  const localSurvivingOrder = localComplete
    .map((r) => r.id)
    .filter((id) => baseById.has(id) && serverIds.has(id))
  const didReorder = baseSurvivingOrder.length === localSurvivingOrder.length
    && baseSurvivingOrder.some((id, idx) => localSurvivingOrder[idx] !== id)

  let ordered = surviving
  if (didReorder) {
    hasChanges = true
    const byId = new Map(surviving.map((r) => [r.id, r]))
    const reorderedBase = localSurvivingOrder
      .map((id) => byId.get(id))
      .filter((r): r is DevModelPreferenceRow => Boolean(r))
    const reorderedSet = new Set(reorderedBase.map((r) => r.id))
    const serverAdded = surviving.filter((r) => !reorderedSet.has(r.id))
    ordered = [...reorderedBase, ...serverAdded]
  }

  const addedRows = localComplete.filter((row) => !baseById.has(row.id) && !serverIds.has(row.id))
  if (addedRows.length > 0) hasChanges = true

  return {
    rows: [...ordered, ...addedRows],
    hasChanges,
  }
}

export type SerializedWriteQueue<Patch extends object, Result> = {
  enqueueAutosave: (patch: Patch) => void
  enqueueImmediate: (buildPatch: () => Patch) => Promise<Result>
  clearQueuedAutosave: () => void
  isRunning: () => boolean
}

/**
 * Single sequential write queue shared by autosave and WebMCP/immediate mutations.
 * Guarantees only one HTTP PUT is ever in flight at a time, coalesces queued autosaves,
 * and lets immediate/WebMCP mutations await every prior queued write before executing.
 */
export const createSerializedWriteQueue = <Patch extends object, Result>(callbacks: {
  send: (patch: Patch) => Promise<Result>
  onAutosaveStart?: () => void
  onAutosaveDone?: (result: Result) => void
  onAutosaveError?: (patch: Patch, error: unknown) => void
  onImmediateStart?: () => void
  onImmediateDone?: (result: Result) => void
  onImmediateError?: (patch: Patch, error: unknown) => void
}): SerializedWriteQueue<Patch, Result> => {
  type QueueItem =
    | { kind: 'autosave'; patch: Patch }
    | {
      kind: 'immediate'
      buildPatch: () => Patch
      resolve: (value: Result) => void
      reject: (error: unknown) => void
    }

  const items: QueueItem[] = []
  let running = false

  const drain = async () => {
    if (running) return
    running = true
    try {
      while (items.length > 0) {
        const next = items.shift()!
        if (next.kind === 'autosave') {
          callbacks.onAutosaveStart?.()
          try {
            const result = await callbacks.send(next.patch)
            callbacks.onAutosaveDone?.(result)
          } catch (error) {
            // Drop any subsequent queued autosave built on the refused state.
            for (let i = items.length - 1; i >= 0; i -= 1) {
              if (items[i]?.kind === 'autosave') items.splice(i, 1)
            }
            callbacks.onAutosaveError?.(next.patch, error)
          }
        } else {
          callbacks.onImmediateStart?.()
          let patch: Patch | null = null
          try {
            patch = next.buildPatch()
            const result = await callbacks.send(patch)
            callbacks.onImmediateDone?.(result)
            next.resolve(result)
          } catch (error) {
            if (patch) callbacks.onImmediateError?.(patch, error)
            next.reject(error)
          }
        }
      }
    } finally {
      running = false
    }
  }

  return {
    enqueueAutosave: (patch: Patch) => {
      const tail = items.at(-1)
      if (tail && tail.kind === 'autosave') {
        tail.patch = { ...tail.patch, ...patch }
      } else {
        items.push({ kind: 'autosave', patch })
      }
      void drain()
    },
    enqueueImmediate: (buildPatch: () => Patch) =>
      new Promise<Result>((resolve, reject) => {
        items.push({ kind: 'immediate', buildPatch, resolve, reject })
        void drain()
      }),
    clearQueuedAutosave: () => {
      for (let i = items.length - 1; i >= 0; i -= 1) {
        if (items[i]?.kind === 'autosave') items.splice(i, 1)
      }
    },
    isRunning: () => running,
  }
}
