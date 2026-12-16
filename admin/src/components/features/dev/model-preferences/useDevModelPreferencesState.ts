import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { arrayMove } from '@dnd-kit/sortable'
import {
  compileDevModelPreferencesPrompt,
  createDefaultDevModelRows,
  effortForChangedModel,
  isDevModelRowComplete,
  ownRecordLookup,
  type DevModelAvailable,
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
  createSerializedWriteQueue,
  extractConflictView,
  mergeServerRowsWithDrafts,
  rebaseDevModelRows,
} from './devModelPreferencesConflict'
import {
  applyRowEffortChange,
  applyRowModelSelection,
  applyRowPresetReset,
  applyRowStaleEffortFix,
  buildFixtureSaveResponse,
  newDevModelRowId,
  selectCatalogForCompiler,
  type DevModelPreferencesPatch,
} from './devModelPreferencesRowOps'

export {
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

export type PendingConflict = {
  baseRows: DevModelPreferenceRow[]
  localRows: DevModelPreferenceRow[]
  patch: DevModelPreferencesPatch
}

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
  const rowsRef = useRef<DevModelPreferenceRow[]>(rows)
  rowsRef.current = rows
  const lastCommittedRowsJson = useRef<string>(
    JSON.stringify((serverData?.rows ?? []).filter(isDevModelRowComplete)),
  )
  const failedRetryablePatch = useRef<DevModelPreferencesPatch | null>(null)
  const restState = useRef<{ patch: DevModelPreferencesPatch | null; timer: number | null }>({
    patch: null,
    timer: null,
  })
  const undoTimer = useRef<number | null>(null)

  const applyServerView = useCallback((next: DevModelPreferencesResponse, preserveDrafts: boolean) => {
    syncedRevision.current = next.revision
    hasSyncedOnce.current = true
    lastSyncedServerRows.current = next.rows
    lastCommittedRowsJson.current = JSON.stringify(next.rows.filter(isDevModelRowComplete))
    setRevision(next.revision)
    setCorrupt(Boolean(next.corrupt))
    setRows((prev) => (preserveDrafts && !next.corrupt ? mergeServerRowsWithDrafts(next.rows, prev) : next.rows))
    setUpgradeNotice(next.upgradeNotice)
    setServerCompiled(next.compiled)
    setCatalogModels(selectCatalogForCompiler(next))
  }, [])

  useEffect(() => {
    if (!serverData || serverData === lastAppliedServerData.current) return
    if (hasSyncedOnce.current && serverData.revision < syncedRevision.current) return
    lastAppliedServerData.current = serverData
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
    async (patch: DevModelPreferencesPatch): Promise<DevModelPreferencesResponse | false> => {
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

      applyServerView(next, !patch.resetToDefaults)
      setPendingConflict(null)
      setSaveError(null)
      failedRetryablePatch.current = null
      return next
    },
    [applyServerView, catalogModels, fixture, mutation, serverData, upgradeNotice],
  )

  const handleWriteFailure = useCallback((patch: DevModelPreferencesPatch, error: unknown) => {
    claimError(error)
    const conflict = extractConflictView(error)
    if (conflict) {
      failedRetryablePatch.current = null
      setSaveError(null)
      setSaveState('idle')
      if (conflict.corrupt) {
        setPendingConflict(null)
        applyServerView(conflict, false)
        return
      }
      setPendingConflict({
        baseRows: lastSyncedServerRows.current,
        localRows: patch.rows ?? rowsRef.current,
        patch,
      })
      applyServerView(conflict, true)
      announce(t('modelPreferences.save.conflict'))
      return
    }
    failedRetryablePatch.current = patch
    setSaveError(error)
    setSaveState('failed')
  }, [announce, applyServerView, t])

  const writeHandlers = useRef({ sendUpdate, handleWriteFailure })
  writeHandlers.current = { sendUpdate, handleWriteFailure }

  const writeQueueRef = useRef<ReturnType<typeof createSerializedWriteQueue<
    DevModelPreferencesPatch,
    DevModelPreferencesResponse | false
  >> | null>(null)
  if (!writeQueueRef.current) {
    writeQueueRef.current = createSerializedWriteQueue({
      send: (patch) => writeHandlers.current.sendUpdate(patch),
      onAutosaveStart: () => {
        setSaveError(null)
        setSaveState('saving')
      },
      onAutosaveDone: (result) => {
        setSaveState((prev) => (result === false ? prev : 'saved'))
      },
      onAutosaveError: (patch, error) => writeHandlers.current.handleWriteFailure(patch, error),
      onImmediateStart: () => {
        setSaveError(null)
        setSaveState('saving')
      },
      onImmediateDone: (result) => {
        setSaveState((prev) => (result === false ? prev : 'saved'))
      },
      onImmediateError: (patch, error) => writeHandlers.current.handleWriteFailure(patch, error),
    })
  }

  const flushRest = useCallback(() => {
    if (restState.current.timer !== null) {
      window.clearTimeout(restState.current.timer)
      restState.current.timer = null
    }
    const patch = restState.current.patch
    restState.current.patch = null
    if (patch) writeQueueRef.current!.enqueueAutosave(patch)
  }, [])

  const queueAutosave = useCallback((patch: DevModelPreferencesPatch, defer = false) => {
    failedRetryablePatch.current = null
    setSaveError(null)
    if (defer) {
      restState.current.patch = { ...(restState.current.patch ?? {}), ...patch }
      if (restState.current.timer !== null) window.clearTimeout(restState.current.timer)
      restState.current.timer = window.setTimeout(flushRest, AUTOSAVE_REST_MS)
      return
    }
    flushRest()
    writeQueueRef.current!.enqueueAutosave(patch)
  }, [flushRest])

  const retrySave = useCallback(() => {
    const patch = failedRetryablePatch.current
    if (!patch) return
    failedRetryablePatch.current = null
    setSaveError(null)
    writeQueueRef.current!.enqueueAutosave(patch)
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
    lastCommittedRowsJson.current = JSON.stringify(rebased.rows)
    queueAutosave({ rows: rebased.rows })
  }, [pendingConflict, queueAutosave])

  const handleDismissConflict = useCallback(() => setPendingConflict(null), [])

  const handleRecoverCorrupt = useCallback(async () => {
    setRecoveringCorrupt(true)
    try {
      await saveImmediate({ resetToDefaults: { removeCustomRows: true } })
    } finally {
      setRecoveringCorrupt(false)
    }
  }, [saveImmediate])

  const effectiveSaveState: AutosaveState = fixture?.initialSaveState && saveState === 'idle'
    ? fixture.initialSaveState
    : saveState

  // Uses server compiler output when synced, or compiles from the exact persisted catalogModels
  // (identical to worker/server compilation — never shadowed by live online-only models).
  const compiled = useMemo(() => {
    if (serverCompiled && rows === lastSyncedServerRows.current) return serverCompiled
    return compileDevModelPreferencesPrompt(rows, catalogModels)
  }, [catalogModels, rows, serverCompiled])

  const showUndo = useCallback((text: string, before: DevModelPreferenceRow[]) => {
    setUndoToast({ text, before })
    if (undoTimer.current !== null) window.clearTimeout(undoTimer.current)
    undoTimer.current = window.setTimeout(() => setUndoToast(null), 7_000)
  }, [])

  useEffect(() => () => {
    if (undoTimer.current !== null) window.clearTimeout(undoTimer.current)
  }, [])

  const commitRows = useCallback((next: DevModelPreferenceRow[], defer = false) => {
    setRows(next)
    setPendingConflict(null)
    const persistable = next.filter(isDevModelRowComplete)
    const nextJson = JSON.stringify(persistable)
    if (nextJson === lastCommittedRowsJson.current) return
    lastCommittedRowsJson.current = nextJson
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
    (rowId: string, choice: { key: DevModelWorkTypePresetKey | null; custom: string }) => {
      commitRows(rows.map((row) =>
        row.id === rowId ? { ...row, workTypeKey: choice.key, workTypeCustom: choice.custom } : row,
      ))
    },
    [commitRows, rows],
  )

  const handleChangeEffort = useCallback(
    (rowId: string, effort: string) => commitRows(applyRowEffortChange(rows, rowId, effort, knownBySlug)),
    [commitRows, knownBySlug, rows],
  )

  const handleChangeMaxEffort = useCallback(
    (rowId: string, maxEffort: string | null) =>
      commitRows(rows.map((row) => (row.id === rowId ? { ...row, maxEffort } : row))),
    [commitRows, rows],
  )

  const handleFixStaleEffort = useCallback(
    (rowId: string) => commitRows(applyRowStaleEffortFix(rows, rowId, knownBySlug)),
    [commitRows, knownBySlug, rows],
  )

  const handleChangeNotes = useCallback(
    (rowId: string, notes: string) =>
      commitRows(rows.map((row) => (row.id === rowId ? { ...row, notes } : row)), true),
    [commitRows, rows],
  )

  const handleDuplicateRow = useCallback((rowId: string) => {
    const idx = rows.findIndex((r) => r.id === rowId)
    if (idx < 0) return
    const copy: DevModelPreferenceRow = {
      ...rows[idx]!,
      id: newDevModelRowId(),
      presetKey: null,
      presetVersion: null,
      editedFromDefault: false,
    }
    commitRows([...rows.slice(0, idx + 1), copy, ...rows.slice(idx + 1)])
  }, [commitRows, rows])

  const handleResetRow = useCallback((rowId: string) => {
    const next = applyRowPresetReset(rows, rowId)
    if (!next) return
    const before = [...rows]
    commitRows(next)
    showUndo(t('modelPreferences.toast.rowReset'), before)
  }, [commitRows, rows, showUndo, t])

  const handleDeleteRow = useCallback((rowId: string) => {
    const target = rows.find((r) => r.id === rowId)
    if (!target) return
    const before = [...rows]
    commitRows(rows.filter((r) => r.id !== rowId))
    const name = ownRecordLookup(knownBySlug, target.modelSlug)?.displayName
      || target.modelSlug
      || t('modelPreferences.reorder.newRow')
    showUndo(t('modelPreferences.toast.deleted', { name }), before)
  }, [commitRows, knownBySlug, rows, showUndo, t])

  const handleConfirmReset = useCallback((removeCustomRows: boolean) => {
    const before = [...rows]
    setResetOpen(false)
    const defaults = createDefaultDevModelRows(serverData?.defaultsVersion ?? 1)
    setRows([...defaults, ...(removeCustomRows ? [] : rows.filter((r) => !r.presetKey))])
    queueAutosave({ resetToDefaults: { removeCustomRows } })
    showUndo(t('modelPreferences.toast.resetDefaults'), before)
  }, [queueAutosave, rows, serverData?.defaultsVersion, showUndo, t])

  const handleDismissUpgrade = useCallback(() => {
    setUpgradeNotice(null)
    if (canEdit) queueAutosave({ dismissUpgradeNotice: true })
  }, [canEdit, queueAutosave])

  return {
    addEmptyRow, announce, announcement, autoOpenTarget, availableModels, canEdit, catalogModels,
    commitRows, compiled, connectedComputers, corrupt, discoveryIncomplete, effectiveSaveState,
    flushRest, handleAddForModel, handleChangeEffort, handleChangeMaxEffort, handleChangeNotes,
    handleConfirmReset, handleDeleteRow, handleDismissConflict, handleDismissUpgrade,
    handleDragReorder, handleDuplicateRow, handleFixStaleEffort, handleReapplyConflict,
    handleRecoverCorrupt, handleResetRow, handleSelectModel, handleSelectWorkType, isLoading,
    knownBySlug, noComputers, pendingConflict, query, recoveringCorrupt, resetOpen, retrySave,
    revision, rows, saveError, saveImmediate, serverData, setAutoOpenTarget, setResetOpen,
    setUndoToast, undoToast, upgradeNotice,
  }
}
