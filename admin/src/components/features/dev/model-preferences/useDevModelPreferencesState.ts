import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { arrayMove } from '@dnd-kit/sortable'
import {
  compileDevModelPreferencesPrompt,
  createDefaultDevModelRows,
  effortForChangedModel,
  isDevModelRowComplete,
  ownRecordLookup,
  type DevModelAvailable,
  type DevModelDroppedRow,
  type DevModelLastKnown,
  type DevModelPreferenceRow,
  type DevModelPreferencesResponse,
  type DevModelPreferencesUpdateBody,
  type DevModelWorkTypePresetKey,
} from '@nessie/schemas/dev-model-preferences'
import { useTranslation } from 'react-i18next'

import { useDevModelPreferences, useSaveDevModelPreferences } from '../../../../facades/dev/model-preferences'
import { AUTOSAVE_REST_MS, type AutosaveState } from '../../../../hooks/useAutosave'
import { claimError } from '../../../../lib/claimed-errors'
import {
  acceptLocalAutosave,
  buildPendingConflictOn409,
  createSerializedWriteQueue,
  extractConflictView,
  mergeAutosavePatches,
  mergeServerRowsWithDrafts,
  prepareQueuedAutosavePatch,
  rebaseDevModelRows,
  type AutosaveQueueEntry,
  type PendingConflictSnapshot,
} from './devModelPreferencesConflict'
import {
  applyRowEffortChange,
  applyRowModelSelection,
  applyRowPresetReset,
  applyRowStaleEffortFix,
  buildFixtureSaveResponse,
  duplicateRowInList,
  newDevModelRowId,
  selectCatalogForCompiler,
  type DevModelPreferencesPatch,
} from './devModelPreferencesRowOps'

export {
  buildPendingConflictOn409,
  extractConflictView,
  mergeServerRowsWithDrafts,
  newDevModelRowId,
  rebaseDevModelRows,
  selectCatalogForCompiler,
  type DevModelPreferencesPatch,
}

export type DevModelPreferencesFixtureProps = {
  initialData?: DevModelPreferencesResponse
  loading?: boolean
  initialSaveState?: AutosaveState
  initialConflict?: boolean
  initialResetOpen?: boolean
  onSaveOverride?: (body: DevModelPreferencesUpdateBody) => Promise<DevModelPreferencesResponse>
}

export type UndoToast = { text: string; before: DevModelPreferenceRow[] }
export type PendingConflict = PendingConflictSnapshot<DevModelPreferencesPatch>

const SAVED_FOR_MS = 2_000

export const useDevModelPreferencesState = (fixture?: DevModelPreferencesFixtureProps) => {
  const { t } = useTranslation('dev')
  const query = useDevModelPreferences(!fixture)
  const mutation = useSaveDevModelPreferences()

  const serverData = fixture?.initialData ?? query.data
  const isLoading = fixture ? Boolean(fixture.loading) : query.isLoading

  const [rows, setRows] = useState<DevModelPreferenceRow[]>(() => serverData?.rows ?? [])
  const [revision, setRevision] = useState<number>(() => serverData?.revision ?? 0)
  const [corrupt, setCorrupt] = useState<boolean>(() => Boolean(serverData?.corrupt))
  const [upgradeNotice, setUpgradeNotice] = useState(serverData?.upgradeNotice ?? null)
  const [droppedCustomRowsNotice, setDroppedCustomRowsNotice] = useState<DevModelDroppedRow[]>(
    () => serverData?.droppedCustomRows ?? [],
  )
  const [serverCompiled, setServerCompiled] = useState(serverData?.compiled ?? null)
  const [catalogModels, setCatalogModels] = useState<Record<string, DevModelLastKnown>>(() =>
    selectCatalogForCompiler(serverData),
  )
  const [saveState, setSaveState] = useState<AutosaveState>('idle')
  const [saveError, setSaveError] = useState<unknown>(null)
  const [pendingConflict, setPendingConflict] = useState<PendingConflict | null>(() =>
    fixture?.initialConflict
      ? { baseRows: serverData?.rows ?? [], localRows: serverData?.rows ?? [], patch: { rows: serverData?.rows ?? [] } }
      : null,
  )
  const [resetOpen, setResetOpen] = useState(Boolean(fixture?.initialResetOpen))
  const [undoToast, setUndoToast] = useState<UndoToast | null>(null)
  const [autoOpenTarget, setAutoOpenTarget] = useState<{ rowId: string; picker: 'model' | 'work' } | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [recoveringCorrupt, setRecoveringCorrupt] = useState(false)

  // Updated synchronously on every server sync / 409 so queued writes never send a stale revision.
  const syncedRevision = useRef<number>(serverData?.revision ?? 0)
  const hasSyncedOnce = useRef<boolean>(Boolean(serverData))
  const lastAppliedServerData = useRef<DevModelPreferencesResponse | undefined>(serverData)
  const lastSyncedServerRows = useRef<DevModelPreferenceRow[]>(serverData?.rows ?? [])
  const pendingConflictRef = useRef<PendingConflict | null>(pendingConflict)
  pendingConflictRef.current = pendingConflict
  const rowsRef = useRef<DevModelPreferenceRow[]>(rows)
  rowsRef.current = rows
  const failedRetryableEntry = useRef<AutosaveQueueEntry<DevModelPreferencesPatch> | null>(null)
  const restState = useRef<{ entry: AutosaveQueueEntry<DevModelPreferencesPatch> | null; timer: number | null }>({
    entry: null,
    timer: null,
  })

  const writeQueueRef = useRef<ReturnType<typeof createSerializedWriteQueue<
    DevModelPreferencesPatch,
    DevModelPreferencesResponse | false
  >> | null>(null)

  const applyServerView = useCallback((
    next: DevModelPreferencesResponse,
    preserveDrafts: boolean,
    pending?: 'autosave' | 'immediate',
  ) => {
    const prevSyncedRows = lastSyncedServerRows.current
    syncedRevision.current = next.revision
    hasSyncedOnce.current = true
    lastSyncedServerRows.current = next.rows
    setRevision(next.revision)
    setCorrupt(Boolean(next.corrupt))
    setRows((prev) => {
      if (next.corrupt) return next.rows
      if (pending === 'autosave') return prev
      if (!preserveDrafts) return next.rows
      if (pending === 'immediate') {
        const rebased = rebaseDevModelRows(prevSyncedRows, prev, next.rows)
        return mergeServerRowsWithDrafts(rebased.rows, prev)
      }
      return mergeServerRowsWithDrafts(next.rows, prev)
    })
    setUpgradeNotice(next.upgradeNotice)
    if (next.droppedCustomRows?.length) setDroppedCustomRowsNotice(next.droppedCustomRows)
    else if (!preserveDrafts) setDroppedCustomRowsNotice([])
    setServerCompiled(next.compiled)
    setCatalogModels(selectCatalogForCompiler(next))
  }, [])

  useEffect(() => {
    if (!serverData || serverData === lastAppliedServerData.current) return
    if (hasSyncedOnce.current && serverData.revision < syncedRevision.current) return
    lastAppliedServerData.current = serverData
    // Invalidation of a completed save may finish after the next edit.
    if (writeQueueRef.current?.isRunning() || restState.current.entry || failedRetryableEntry.current) return
    applyServerView(serverData, hasSyncedOnce.current)
  }, [applyServerView, serverData])

  useEffect(() => {
    if (saveState !== 'saved') return undefined
    const timer = window.setTimeout(() => {
      setSaveState((prev) => (prev === 'saved' ? 'idle' : prev))
    }, SAVED_FOR_MS)
    return () => window.clearTimeout(timer)
  }, [saveState])

  const announce = useCallback((message: string) => {
    setAnnouncement('')
    window.setTimeout(() => setAnnouncement(message), 20)
  }, [])

  const availableModels = useMemo(() => serverData?.availableModels ?? [], [serverData])
  const knownBySlug = useMemo(
    () => Object.fromEntries(availableModels.map((m) => [m.slug, m])),
    [availableModels],
  )
  const canEdit = serverData?.canEdit ?? false
  const connectedComputers = serverData?.connectedComputers ?? 0
  const discoveryIncomplete = serverData?.discoveryIncomplete ?? false
  const noComputers = connectedComputers === 0 && availableModels.length === 0

  const sendUpdate = useCallback(
    async (patch: DevModelPreferencesPatch, source: 'autosave' | 'immediate'): Promise<DevModelPreferencesResponse | false> => {
      if (patch.rows && !patch.rows.some(isDevModelRowComplete) && patch.rows.length > 0) return false
      const payload: DevModelPreferencesUpdateBody = { ...patch, expectedRevision: syncedRevision.current }
      const next = fixture?.onSaveOverride
        ? await fixture.onSaveOverride(payload)
        : fixture
          ? buildFixtureSaveResponse({
            serverData: serverData!,
            patch,
            currentRevision: syncedRevision.current,
            currentRows: rowsRef.current,
            catalogModels,
            upgradeNotice,
          })
          : await mutation.mutateAsync(payload)

      const hasPendingLocal = Boolean(restState.current.entry || writeQueueRef.current?.hasQueuedAutosave())
      if (source === 'autosave') {
        writeQueueRef.current?.acceptLocalSave(payload.expectedRevision, next)
        acceptLocalAutosave(restState.current.entry, payload.expectedRevision, next)
      }
      applyServerView(next, !patch.resetToDefaults, hasPendingLocal ? source : undefined)
      setSaveError(null)
      failedRetryableEntry.current = null
      return next
    },
    [applyServerView, catalogModels, fixture, mutation, serverData, upgradeNotice],
  )

  const prepareAutosave = useCallback(
    (entry: AutosaveQueueEntry<DevModelPreferencesPatch>): DevModelPreferencesPatch | null => {
      const prepared = prepareQueuedAutosavePatch(entry, syncedRevision.current, lastSyncedServerRows.current)
      if (!prepared) return null
      if (prepared.rebasedRows) {
        setRows((prev) => mergeServerRowsWithDrafts(prepared.rebasedRows!, prev))
      }
      return prepared.patch
    },
    [],
  )

  const clearRestTimer = () => {
    if (restState.current.timer !== null) {
      window.clearTimeout(restState.current.timer)
      restState.current.timer = null
    }
  }

  const handleWriteFailure = useCallback((attempt: DevModelPreferencesPatch, error: unknown,
    queued?: AutosaveQueueEntry<DevModelPreferencesPatch>) => {
    claimError(error)
    const later = restState.current.entry ?? queued
    const patch = later ? mergeAutosavePatches(attempt, later.patch) : attempt
    clearRestTimer()
    restState.current.entry = null
    const conflict = extractConflictView(error)
    if (conflict) {
      writeQueueRef.current?.clearQueuedAutosave()
      failedRetryableEntry.current = null
      setSaveError(null)
      setSaveState('idle')
      if (conflict.corrupt) {
        setPendingConflict(null)
        applyServerView(conflict, false)
        return
      }
      setPendingConflict(
        buildPendingConflictOn409(pendingConflictRef.current, lastSyncedServerRows.current, rowsRef.current, patch),
      )
      applyServerView(conflict, true)
      announce(t('modelPreferences.save.conflict'))
      return
    }
    failedRetryableEntry.current = later
      ? { ...later, patch }
      : { patch, baseRevision: syncedRevision.current, baseRows: lastSyncedServerRows.current }
    setSaveError(error)
    setSaveState('failed')
  }, [announce, applyServerView, t])

  const writeHandlers = useRef({ sendUpdate, prepareAutosave, handleWriteFailure })
  writeHandlers.current = { sendUpdate, prepareAutosave, handleWriteFailure }

  if (!writeQueueRef.current) {
    const onStart = () => { setSaveError(null); setSaveState('saving') }
    const onDone = (result: DevModelPreferencesResponse | false) => {
      if (result && !restState.current.entry) setSaveState('saved')
    }
    const onErr: typeof handleWriteFailure = (...args) => writeHandlers.current.handleWriteFailure(...args)
    writeQueueRef.current = createSerializedWriteQueue({
      send: (patch, source) => writeHandlers.current.sendUpdate(patch, source),
      prepareAutosave: (entry) => writeHandlers.current.prepareAutosave(entry),
      onAutosaveStart: onStart, onAutosaveDone: onDone, onAutosaveError: onErr,
      onImmediateStart: onStart, onImmediateDone: onDone, onImmediateError: onErr,
    })
  }

  const flushRest = useCallback(() => {
    clearRestTimer()
    const entry = restState.current.entry
    restState.current.entry = null
    if (entry) writeQueueRef.current!.enqueueAutosave(entry)
  }, [])

  const queueAutosave = useCallback((patch: DevModelPreferencesPatch, defer = false) => {
    failedRetryableEntry.current = null
    setSaveError(null)
    const entry: AutosaveQueueEntry<DevModelPreferencesPatch> = {
      patch,
      baseRevision: syncedRevision.current,
      baseRows: [...lastSyncedServerRows.current],
    }
    if (defer) {
      const prev = restState.current.entry
      restState.current.entry = prev
        ? { baseRevision: prev.baseRevision, baseRows: prev.baseRows, patch: { ...prev.patch, ...patch } }
        : entry
      if (restState.current.timer !== null) window.clearTimeout(restState.current.timer)
      restState.current.timer = window.setTimeout(flushRest, AUTOSAVE_REST_MS)
      return
    }
    flushRest()
    writeQueueRef.current!.enqueueAutosave(entry)
  }, [flushRest])

  const retrySave = useCallback(() => {
    const entry = failedRetryableEntry.current
    if (!entry) return
    failedRetryableEntry.current = null
    setSaveError(null)
    writeQueueRef.current!.enqueueAutosave(entry)
  }, [])

  useEffect(() => flushRest, [flushRest])

  const saveImmediate = useCallback(
    async (
      patchOrBuilder:
        | DevModelPreferencesPatch
        | ((latestRows: readonly DevModelPreferenceRow[]) => DevModelPreferencesPatch),
    ): Promise<DevModelPreferencesResponse> => {
      flushRest()
      const result = await writeQueueRef.current!.enqueueImmediate(() =>
        typeof patchOrBuilder === 'function' ? patchOrBuilder(rowsRef.current) : patchOrBuilder,
      )
      if (!result) throw new Error('The row is incomplete and could not be saved.')
      return result
    },
    [flushRest],
  )

  const handleReapplyConflict = useCallback(() => {
    if (!pendingConflict) return
    const pending = pendingConflict
    setPendingConflict(null)
    if (pending.patch.resetToDefaults) {
      queueAutosave({ resetToDefaults: pending.patch.resetToDefaults })
      return
    }
    const rebased = rebaseDevModelRows(pending.baseRows, pending.localRows, lastSyncedServerRows.current)
    setRows(mergeServerRowsWithDrafts(rebased.rows, rowsRef.current))
    queueAutosave({ rows: rebased.rows })
  }, [pendingConflict, queueAutosave])

  const handleDismissConflict = useCallback(() => setPendingConflict(null), [])

  const handleRecoverCorrupt = useCallback(async () => {
    setRecoveringCorrupt(true)
    setPendingConflict(null)
    try {
      await saveImmediate({ resetToDefaults: { removeCustomRows: true } })
    } finally {
      setRecoveringCorrupt(false)
    }
  }, [saveImmediate])

  const effectiveSaveState: AutosaveState = fixture?.initialSaveState && saveState === 'idle'
    ? fixture.initialSaveState
    : saveState

  const compiled = useMemo(() => {
    if (serverCompiled && rows === lastSyncedServerRows.current) return serverCompiled
    return compileDevModelPreferencesPrompt(rows, catalogModels)
  }, [catalogModels, rows, serverCompiled])

  useEffect(() => {
    if (!undoToast) return undefined
    const timer = window.setTimeout(() => setUndoToast(null), 7_000)
    return () => window.clearTimeout(timer)
  }, [undoToast])

  // Editing while a conflict banner is showing keeps `pendingConflict` intact until explicitly applied/discarded.
  const commitRows = useCallback((next: DevModelPreferenceRow[], defer = false) => {
    setRows(next)
    const persistable = next.filter(isDevModelRowComplete)
    if (JSON.stringify(persistable) === JSON.stringify(rowsRef.current.filter(isDevModelRowComplete))) return
    queueAutosave({ rows: persistable }, defer)
  }, [queueAutosave])

  const addEmptyRow = useCallback((
    prefill?: Partial<DevModelPreferenceRow>,
    openPicker: 'model' | 'work' = 'model',
  ) => {
    const draft: DevModelPreferenceRow = {
      id: newDevModelRowId(),
      presetKey: null,
      presetVersion: null,
      editedFromDefault: false,
      modelSlug: prefill?.modelSlug ?? '',
      workTypeKey: prefill?.workTypeKey ?? null,
      workTypeCustom: prefill?.workTypeCustom ?? '',
      effort: prefill?.effort ?? null,
      maxEffort: prefill?.maxEffort ?? null,
      notes: prefill?.notes ?? '',
    }
    setRows((prev) => [...prev, draft])
    setAutoOpenTarget({ rowId: draft.id, picker: openPicker })
  }, [])

  const handleAddForModel = useCallback((model: DevModelAvailable) => {
    const picked = effortForChangedModel(null, null, model.efforts)
    addEmptyRow({ modelSlug: model.slug, effort: picked.effort, maxEffort: picked.maxEffort }, 'work')
  }, [addEmptyRow])

  const handleDragReorder = useCallback((activeId: string, overId: string) => {
    const from = rows.findIndex((r) => r.id === activeId)
    const to = rows.findIndex((r) => r.id === overId)
    if (from < 0 || to < 0 || from === to) return
    const next = arrayMove(rows, from, to)
    commitRows(next)
    const moved = rows[from]!
    const name = ownRecordLookup(knownBySlug, moved.modelSlug)?.displayName
      || moved.modelSlug
      || t('modelPreferences.reorder.newRow')
    announce(t('modelPreferences.reorder.moved', { name, priority: to + 1, total: next.length }))
  }, [announce, commitRows, knownBySlug, rows, t])

  const handleSelectModel = useCallback((rowId: string, slug: string) => {
    const { next, needsWorkType } = applyRowModelSelection(rows, rowId, slug, knownBySlug)
    commitRows(next)
    if (needsWorkType) setAutoOpenTarget({ rowId, picker: 'work' })
  }, [commitRows, knownBySlug, rows])

  const handleSelectWorkType = useCallback(
    (rowId: string, choice: { key: DevModelWorkTypePresetKey | null; custom: string }) =>
      commitRows(rows.map((r) => (
        r.id === rowId ? { ...r, workTypeKey: choice.key, workTypeCustom: choice.custom } : r
      ))),
    [commitRows, rows],
  )
  const handleChangeEffort = useCallback(
    (rowId: string, effort: string) => commitRows(applyRowEffortChange(rows, rowId, effort, knownBySlug)),
    [commitRows, knownBySlug, rows],
  )
  const handleChangeMaxEffort = useCallback(
    (rowId: string, maxEffort: string | null) =>
      commitRows(rows.map((r) => (r.id === rowId ? { ...r, maxEffort } : r))),
    [commitRows, rows],
  )
  const handleFixStaleEffort = useCallback(
    (rowId: string) => commitRows(applyRowStaleEffortFix(rows, rowId, knownBySlug)),
    [commitRows, knownBySlug, rows],
  )
  const handleChangeNotes = useCallback(
    (rowId: string, notes: string) => commitRows(rows.map((r) => (r.id === rowId ? { ...r, notes } : r)), true),
    [commitRows, rows],
  )
  const handleDuplicateRow = useCallback((rowId: string) => {
    const next = duplicateRowInList(rows, rowId)
    if (next) commitRows(next)
  }, [commitRows, rows])
  const handleResetRow = useCallback((rowId: string) => {
    const next = applyRowPresetReset(rows, rowId)
    if (!next) return
    const before = [...rows]
    commitRows(next)
    setUndoToast({ text: t('modelPreferences.toast.rowReset'), before })
  }, [commitRows, rows, t])

  const handleDeleteRow = useCallback((rowId: string) => {
    const target = rows.find((r) => r.id === rowId)
    if (!target) return
    const before = [...rows]
    commitRows(rows.filter((r) => r.id !== rowId))
    const name = ownRecordLookup(knownBySlug, target.modelSlug)?.displayName
      || target.modelSlug
      || t('modelPreferences.reorder.newRow')
    setUndoToast({ text: t('modelPreferences.toast.deleted', { name }), before })
  }, [commitRows, knownBySlug, rows, t])

  const handleConfirmReset = useCallback((removeCustomRows: boolean) => {
    const before = [...rows]
    setResetOpen(false)
    const defaults = createDefaultDevModelRows(serverData?.defaultsVersion ?? 1)
    setRows([...defaults, ...(removeCustomRows ? [] : rows.filter((r) => !r.presetKey))])
    queueAutosave({ resetToDefaults: { removeCustomRows } })
    setUndoToast({ text: t('modelPreferences.toast.resetDefaults'), before })
  }, [queueAutosave, rows, serverData?.defaultsVersion, t])

  const handleDismissUpgrade = useCallback(() => {
    setUpgradeNotice(null)
    if (canEdit) queueAutosave({ dismissUpgradeNotice: true })
  }, [canEdit, queueAutosave])
  const handleDismissDroppedCustomRows = useCallback(() => setDroppedCustomRowsNotice([]), [])

  return {
    addEmptyRow, announce, announcement, autoOpenTarget, availableModels, canEdit, catalogModels,
    commitRows, compiled, connectedComputers, corrupt, discoveryIncomplete, droppedCustomRowsNotice,
    effectiveSaveState, flushRest, handleAddForModel, handleChangeEffort, handleChangeMaxEffort,
    handleChangeNotes, handleConfirmReset, handleDeleteRow, handleDismissConflict,
    handleDismissDroppedCustomRows, handleDismissUpgrade, handleDragReorder, handleDuplicateRow,
    handleFixStaleEffort, handleReapplyConflict, handleRecoverCorrupt, handleResetRow,
    handleSelectModel, handleSelectWorkType, isLoading, knownBySlug, noComputers, pendingConflict,
    query, recoveringCorrupt, resetOpen, retrySave, revision, rows, saveError, saveImmediate,
    serverData, setAutoOpenTarget, setResetOpen, setUndoToast, undoToast, upgradeNotice,
  }
}
