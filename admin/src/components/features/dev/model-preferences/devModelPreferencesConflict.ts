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

export type PendingConflictSnapshot<Patch extends object> = {
  baseRows: DevModelPreferenceRow[]
  localRows: DevModelPreferenceRow[]
  patch: Patch
}

/**
 * Captures the complete current local rows into the pending conflict set on a 409,
 * preserving both any already-pending conflict edits and any second edit queued
 * behind the failing request.
 */
export const buildPendingConflictOn409 = <Patch extends { rows?: DevModelPreferenceRow[]; resetToDefaults?: unknown }>(
  existingPending: PendingConflictSnapshot<Patch> | null,
  lastSyncedRows: readonly DevModelPreferenceRow[],
  currentLocalRows: readonly DevModelPreferenceRow[],
  attemptedPatch: Patch,
): PendingConflictSnapshot<Patch> => {
  const localComplete = currentLocalRows.filter(isDevModelRowComplete)
  if (!existingPending) {
    const baseRows = [...lastSyncedRows]
    const localRows = [...currentLocalRows]
    const patch = attemptedPatch.resetToDefaults
      ? attemptedPatch
      : ({ ...attemptedPatch, rows: localComplete } as Patch)
    return { baseRows, localRows, patch }
  }
  // Combine previous pending edits with newer local edits made while the banner was up.
  const combinedLocal = rebaseDevModelRows(lastSyncedRows, localComplete, existingPending.localRows).rows
  return {
    baseRows: existingPending.baseRows,
    localRows: combinedLocal,
    patch: attemptedPatch.resetToDefaults
      ? attemptedPatch
      : ({ ...attemptedPatch, rows: combinedLocal } as Patch),
  }
}

export type AutosaveQueueEntry<Patch extends object> = {
  patch: Patch
  baseRevision: number
  baseRows: DevModelPreferenceRow[]
}

/** A later table edit already includes our own optimistic changes. Advancing
 * its base on that exact acknowledgement keeps a reversal (including Undo)
 * distinct from an unchanged field. Other writers still need a rebase. */
export const acceptLocalAutosave = <Patch extends object>(
  entry: AutosaveQueueEntry<Patch> | null,
  sentRevision: number,
  saved: Pick<DevModelPreferencesResponse, 'revision' | 'rows'>,
) => {
  if (entry?.baseRevision !== sentRevision) return
  entry.baseRevision = saved.revision
  entry.baseRows = saved.rows
}

/** A reset replaces the table. The API gives reset priority over rows, so a
 * later full table (for example an Undo) must replace a pending reset too. */
export const mergeAutosavePatches = <Patch extends object>(before: Patch, after: Patch): Patch => {
  const combined: Patch & { rows?: unknown; resetToDefaults?: unknown } = { ...before, ...after }
  if ('rows' in after) delete combined.resetToDefaults
  if ('resetToDefaults' in after) delete combined.rows
  return combined
}

/**
 * Prepares a queued autosave entry right before send. If the revision has not moved,
 * returns the patch as-is. If the revision advanced (e.g. a WebMCP save landed while
 * the user edited a note), rebases the queued rows onto `currentServerRows` so the
 * stale pre-change snapshot is never sent with a newer revision.
 */
export const prepareQueuedAutosavePatch = <
  Patch extends { rows?: DevModelPreferenceRow[]; resetToDefaults?: unknown },
>(
  entry: AutosaveQueueEntry<Patch>,
  currentRevision: number,
  currentServerRows: readonly DevModelPreferenceRow[],
): { patch: Patch; rebasedRows?: DevModelPreferenceRow[] } | null => {
  if (entry.baseRevision === currentRevision) return { patch: entry.patch }
  if (entry.patch.rows) {
    const rebased = rebaseDevModelRows(entry.baseRows, entry.patch.rows, currentServerRows)
    if (!rebased.hasChanges) return null
    return { patch: { ...entry.patch, rows: rebased.rows }, rebasedRows: rebased.rows }
  }
  if (entry.patch.resetToDefaults) return null
  return { patch: entry.patch }
}

export type SerializedWriteQueue<Patch extends object, Result> = {
  enqueueAutosave: (entry: AutosaveQueueEntry<Patch>) => void
  enqueueImmediate: (buildPatch: () => Patch) => Promise<Result>
  clearQueuedAutosave: () => void
  hasQueuedAutosave: () => boolean
  acceptLocalSave: (sentRevision: number, saved: Pick<DevModelPreferencesResponse, 'revision' | 'rows'>) => void
  isRunning: () => boolean
}

/**
 * Single sequential write queue shared by autosave and WebMCP/immediate mutations.
 * - Only one HTTP PUT is ever in flight at a time.
 * - Queued edits follow acknowledgements of this editor's autosaves. Other
 *   revisions must go through prepareAutosave to preserve concurrent changes.
 * - On ANY error (autosave OR immediate), queued autosaves built on stale state are
 *   dropped so they never overwrite a teammate's newer revision.
 */
export const createSerializedWriteQueue = <Patch extends object, Result>(callbacks: {
  send: (patch: Patch, source: 'autosave' | 'immediate') => Promise<Result>
  prepareAutosave?: (entry: AutosaveQueueEntry<Patch>) => Patch | null
  onAutosaveStart?: () => void
  onAutosaveDone?: (result: Result) => void
  onAutosaveError?: (patch: Patch, error: unknown, queued?: AutosaveQueueEntry<Patch>) => void
  onImmediateStart?: () => void
  onImmediateDone?: (result: Result) => void
  onImmediateError?: (patch: Patch, error: unknown) => void
}): SerializedWriteQueue<Patch, Result> => {
  type QueueItem =
    | { kind: 'autosave'; entry: AutosaveQueueEntry<Patch> }
    | {
      kind: 'immediate'
      buildPatch: () => Patch
      resolve: (value: Result) => void
      reject: (error: unknown) => void
    }

  const items: QueueItem[] = []
  let running = false

  const dropQueuedAutosaves = () => {
    let latest: AutosaveQueueEntry<Patch> | undefined
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const item = items[i]
      if (item?.kind === 'autosave') {
        latest ??= item.entry
        items.splice(i, 1)
      }
    }
    return latest
  }

  const drain = async () => {
    if (running) return
    running = true
    try {
      while (items.length > 0) {
        const next = items.shift()!
        if (next.kind === 'autosave') {
          const prepared = callbacks.prepareAutosave
            ? callbacks.prepareAutosave(next.entry)
            : next.entry.patch
          if (!prepared) continue
          callbacks.onAutosaveStart?.()
          try {
            const result = await callbacks.send(prepared, 'autosave')
            callbacks.onAutosaveDone?.(result)
          } catch (error) {
            const queued = dropQueuedAutosaves()
            callbacks.onAutosaveError?.(prepared, error, queued)
          }
        } else {
          callbacks.onImmediateStart?.()
          let patch: Patch | null = null
          try {
            patch = next.buildPatch()
            const result = await callbacks.send(patch, 'immediate')
            callbacks.onImmediateDone?.(result)
            next.resolve(result)
          } catch (error) {
            dropQueuedAutosaves()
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
    enqueueAutosave: (entry: AutosaveQueueEntry<Patch>) => {
      const tail = items.at(-1)
      if (tail && tail.kind === 'autosave') {
        // Keep the earliest baseRevision/baseRows so rebasing covers every coalesced edit.
        tail.entry = {
          baseRevision: tail.entry.baseRevision,
          baseRows: tail.entry.baseRows,
          patch: mergeAutosavePatches(tail.entry.patch, entry.patch),
        }
      } else {
        items.push({ kind: 'autosave', entry })
      }
      void drain()
    },
    enqueueImmediate: (buildPatch: () => Patch) =>
      new Promise<Result>((resolve, reject) => {
        items.push({ kind: 'immediate', buildPatch, resolve, reject })
        void drain()
      }),
    clearQueuedAutosave: dropQueuedAutosaves,
    acceptLocalSave: (sentRevision, saved) => {
      for (const item of items) {
        if (item.kind === 'autosave') acceptLocalAutosave(item.entry, sentRevision, saved)
      }
    },
    hasQueuedAutosave: () => items.some((item) => item.kind === 'autosave'),
    isRunning: () => running,
  }
}
