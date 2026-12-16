import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { arrayMove } from '@dnd-kit/sortable'
import {
  compareEffortLevels,
  compileDevModelPreferencesPrompt,
  createDefaultDevModelRows,
  DEV_MODEL_PRESET_DEFAULTS,
  effortForChangedModel,
  isDevModelRowComplete,
  type DevModelAvailable,
  type DevModelPreferenceRow,
  type DevModelPreferencesResponse,
  type DevModelPreferencesUpdateBody,
  type DevModelWorkTypePresetKey,
} from '@nessie/schemas/dev-model-preferences'
import { useTranslation } from 'react-i18next'

import { useDevModelPreferences, useSaveDevModelPreferences } from '../../../../facades/dev/model-preferences'
import { useAutosave, type AutosaveState } from '../../../../hooks/useAutosave'

export const newDevModelRowId = () =>
  `custom:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

export type DevModelPreferencesPatch = Omit<DevModelPreferencesUpdateBody, 'expectedRevision'>

export type DevModelPreferencesFixtureProps = {
  initialData?: DevModelPreferencesResponse
  loading?: boolean
  initialSaveState?: AutosaveState
  initialConflict?: boolean
  initialResetOpen?: boolean
  onSaveOverride?: (body: DevModelPreferencesUpdateBody) => Promise<DevModelPreferencesResponse>
}

export type UndoToast = { text: string; before: DevModelPreferenceRow[] }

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

export const useDevModelPreferencesState = (fixture?: DevModelPreferencesFixtureProps) => {
  const { t } = useTranslation('dev')
  const query = useDevModelPreferences(!fixture)
  const mutation = useSaveDevModelPreferences()

  const serverData = fixture?.initialData ?? query.data
  const isLoading = fixture ? Boolean(fixture.loading) : query.isLoading

  const [rows, setRows] = useState<DevModelPreferenceRow[]>(() => serverData?.rows ?? [])
  const [revision, setRevision] = useState<number>(() => serverData?.revision ?? 0)
  const [upgradeNotice, setUpgradeNotice] = useState(serverData?.upgradeNotice ?? null)
  const [serverCompiled, setServerCompiled] = useState(serverData?.compiled ?? null)
  const [conflictMsg, setConflictMsg] = useState<string | null>(
    fixture?.initialConflict ? t('modelPreferences.save.conflict') : null,
  )
  const [resetOpen, setResetOpen] = useState(Boolean(fixture?.initialResetOpen))
  const [undoToast, setUndoToast] = useState<UndoToast | null>(null)
  const [autoOpenTarget, setAutoOpenTarget] = useState<{ rowId: string; picker: 'model' | 'work' } | null>(null)
  const [announcement, setAnnouncement] = useState('')

  // Updated synchronously on every server sync / 409 so queued writes and retries never send a stale revision.
  const syncedRevision = useRef<number>(serverData?.revision ?? 0)
  const hasSyncedOnce = useRef<boolean>(Boolean(serverData))
  const rowsRef = useRef<DevModelPreferenceRow[]>(rows)
  rowsRef.current = rows
  const lastCommittedRowsJson = useRef<string>(
    JSON.stringify((serverData?.rows ?? []).filter(isDevModelRowComplete)),
  )
  const undoTimer = useRef<number | null>(null)

  const applyServerView = useCallback((next: DevModelPreferencesResponse, preserveDrafts: boolean) => {
    syncedRevision.current = next.revision
    hasSyncedOnce.current = true
    lastCommittedRowsJson.current = JSON.stringify(next.rows.filter(isDevModelRowComplete))
    setRevision(next.revision)
    setRows((prev) => (preserveDrafts ? mergeServerRowsWithDrafts(next.rows, prev) : next.rows))
    setUpgradeNotice(next.upgradeNotice)
    setServerCompiled(next.compiled)
  }, [])

  useEffect(() => {
    if (!serverData) return
    if (hasSyncedOnce.current && syncedRevision.current === serverData.revision) return
    applyServerView(serverData, hasSyncedOnce.current)
  }, [applyServerView, serverData])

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
    if (patch.rows && !patch.rows.some(isDevModelRowComplete) && patch.rows.length > 0) {
      return false
    }
    const payload: DevModelPreferencesUpdateBody = {
      ...patch,
      expectedRevision: syncedRevision.current,
    }
    const next = fixture?.onSaveOverride
      ? await fixture.onSaveOverride(payload)
      : fixture
        ? (() => {
          const baseRows = patch.resetToDefaults
            ? [
              ...createDefaultDevModelRows(serverData?.defaultsVersion ?? 1),
              ...(patch.resetToDefaults.removeCustomRows ? [] : rowsRef.current.filter((r) => !r.presetKey)),
            ]
            : (patch.rows ?? rowsRef.current)
          return {
            ...(serverData!),
            revision: syncedRevision.current + 1,
            rows: baseRows,
            upgradeNotice: patch.dismissUpgradeNotice ? null : upgradeNotice,
            compiled: compileDevModelPreferencesPrompt(baseRows, knownBySlug),
          }
        })()
        : await mutation.mutateAsync(payload)

    applyServerView(next, !patch.resetToDefaults)
    setConflictMsg(null)
    return next
  }, [applyServerView, fixture, knownBySlug, mutation, serverData, upgradeNotice])

  const autosave = useAutosave<DevModelPreferencesPatch>(sendUpdate, (_patch, error) => {
    const conflict = extractConflictView(error)
    if (conflict) {
      applyServerView(conflict, true)
      setConflictMsg(t('modelPreferences.save.conflict'))
      announce(t('modelPreferences.save.conflict'))
    }
  })

  const saveImmediate = useCallback(async (patch: DevModelPreferencesPatch): Promise<DevModelPreferencesResponse> => {
    autosave.flush()
    try {
      const result = await sendUpdate(patch)
      if (!result) throw new Error('The row is incomplete and could not be saved.')
      return result
    } catch (error) {
      const conflict = extractConflictView(error)
      if (conflict) {
        applyServerView(conflict, true)
        setConflictMsg(t('modelPreferences.save.conflict'))
        announce(t('modelPreferences.save.conflict'))
      }
      throw error
    }
  }, [announce, applyServerView, autosave, sendUpdate, t])

  const effectiveSaveState: AutosaveState = fixture?.initialSaveState && autosave.state === 'idle'
    ? fixture.initialSaveState
    : autosave.state

  // Uses server compiler output when synced, or the exact shared compiler during local drafts.
  const compiled = useMemo(() => {
    if (serverCompiled && serverData && rows === serverData.rows) return serverCompiled
    return compileDevModelPreferencesPrompt(rows, knownBySlug)
  }, [knownBySlug, rows, serverCompiled, serverData])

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
    setConflictMsg(null)
    const persistable = next.filter(isDevModelRowComplete)
    const nextJson = JSON.stringify(persistable)
    if (nextJson === lastCommittedRowsJson.current) return
    lastCommittedRowsJson.current = nextJson
    if (defer) autosave.saveAfterRest({ rows: persistable })
    else autosave.save({ rows: persistable })
  }, [autosave])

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
    const name = knownBySlug[moved.modelSlug]?.displayName || moved.modelSlug || t('modelPreferences.reorder.newRow')
    announce(t('modelPreferences.reorder.moved', { name, priority: to + 1, total: next.length }))
  }, [announce, commitRows, knownBySlug, rows, t])

  const handleSelectModel = useCallback((rowId: string, slug: string) => {
    const levels = knownBySlug[slug]?.efforts ?? []
    let needsWorkType = false
    const next = rows.map((row) => {
      if (row.id !== rowId) return row
      const nextEffort = effortForChangedModel(row.effort, row.maxEffort, levels)
      if (row.workTypeKey === null && row.workTypeCustom.trim().length === 0) needsWorkType = true
      return { ...row, modelSlug: slug, effort: nextEffort.effort, maxEffort: nextEffort.maxEffort }
    })
    commitRows(next)
    if (needsWorkType) setAutoOpenTarget({ rowId, picker: 'work' })
  }, [commitRows, knownBySlug, rows])

  const handleSelectWorkType = useCallback(
    (rowId: string, choice: { key: DevModelWorkTypePresetKey | null; custom: string }) => {
      const next = rows.map((row) =>
        row.id === rowId ? { ...row, workTypeKey: choice.key, workTypeCustom: choice.custom } : row,
      )
      commitRows(next)
    },
    [commitRows, rows],
  )

  const handleChangeEffort = useCallback((rowId: string, effort: string) => {
    const next = rows.map((row) => {
      if (row.id !== rowId) return row
      const levels = knownBySlug[row.modelSlug]?.efforts ?? []
      const cleanEffort = effort || null
      const keepMax = row.maxEffort && cleanEffort
        && levels.includes(row.maxEffort)
        && compareEffortLevels(row.maxEffort, cleanEffort, levels) > 0
      return { ...row, effort: cleanEffort, maxEffort: keepMax ? row.maxEffort : null }
    })
    commitRows(next)
  }, [commitRows, knownBySlug, rows])

  const handleChangeMaxEffort = useCallback((rowId: string, maxEffort: string | null) => {
    const next = rows.map((row) => (row.id === rowId ? { ...row, maxEffort } : row))
    commitRows(next)
  }, [commitRows, rows])

  const handleFixStaleEffort = useCallback((rowId: string) => {
    const next = rows.map((row) => {
      if (row.id !== rowId) return row
      const levels = knownBySlug[row.modelSlug]?.efforts ?? []
      if (levels.length === 0) return { ...row, effort: null, maxEffort: null }
      const effort = row.effort && levels.includes(row.effort) ? row.effort : levels.at(-1)!
      const maxEffort = row.maxEffort && levels.includes(row.maxEffort)
        && compareEffortLevels(row.maxEffort, effort, levels) > 0
        ? row.maxEffort : null
      return { ...row, effort, maxEffort }
    })
    commitRows(next)
  }, [commitRows, knownBySlug, rows])

  const handleChangeNotes = useCallback((rowId: string, notes: string) => {
    const next = rows.map((row) => (row.id === rowId ? { ...row, notes } : row))
    commitRows(next, true)
  }, [commitRows, rows])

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
    const next = [...rows.slice(0, idx + 1), copy, ...rows.slice(idx + 1)]
    commitRows(next)
  }, [commitRows, rows])

  const handleResetRow = useCallback((rowId: string) => {
    const target = rows.find((r) => r.id === rowId)
    if (!target?.presetKey) return
    const preset = DEV_MODEL_PRESET_DEFAULTS.find((p) => p.presetKey === target.presetKey)
    if (!preset) return
    const before = [...rows]
    const next = rows.map((row) => (row.id === rowId ? {
      ...row,
      editedFromDefault: false,
      modelSlug: preset.modelSlug,
      workTypeKey: preset.workTypeKey,
      workTypeCustom: '',
      effort: preset.effort,
      maxEffort: preset.maxEffort,
      notes: preset.notes,
    } : row))
    commitRows(next)
    showUndo(t('modelPreferences.toast.rowReset'), before)
  }, [commitRows, rows, showUndo, t])

  const handleDeleteRow = useCallback((rowId: string) => {
    const target = rows.find((r) => r.id === rowId)
    if (!target) return
    const before = [...rows]
    const next = rows.filter((r) => r.id !== rowId)
    commitRows(next)
    const name = knownBySlug[target.modelSlug]?.displayName || target.modelSlug || t('modelPreferences.reorder.newRow')
    showUndo(t('modelPreferences.toast.deleted', { name }), before)
  }, [commitRows, knownBySlug, rows, showUndo, t])

  const handleConfirmReset = useCallback((removeCustomRows: boolean) => {
    const before = [...rows]
    setResetOpen(false)
    const defaults = createDefaultDevModelRows(serverData?.defaultsVersion ?? 1)
    const next = [...defaults, ...(removeCustomRows ? [] : rows.filter((r) => !r.presetKey))]
    setRows(next)
    autosave.save({ resetToDefaults: { removeCustomRows } })
    showUndo(t('modelPreferences.toast.resetDefaults'), before)
  }, [autosave, rows, serverData?.defaultsVersion, showUndo, t])

  const handleDismissUpgrade = useCallback(() => {
    setUpgradeNotice(null)
    if (canEdit) autosave.save({ dismissUpgradeNotice: true })
  }, [autosave, canEdit])

  return {
    addEmptyRow,
    announce,
    announcement,
    autoOpenTarget,
    autosave,
    availableModels,
    canEdit,
    commitRows,
    compiled,
    conflictMsg,
    connectedComputers,
    discoveryIncomplete,
    effectiveSaveState,
    handleAddForModel,
    handleChangeEffort,
    handleChangeMaxEffort,
    handleChangeNotes,
    handleConfirmReset,
    handleDeleteRow,
    handleDismissUpgrade,
    handleDragReorder,
    handleDuplicateRow,
    handleFixStaleEffort,
    handleResetRow,
    handleSelectModel,
    handleSelectWorkType,
    isLoading,
    knownBySlug,
    noComputers,
    query,
    resetOpen,
    revision,
    rows,
    saveImmediate,
    serverData,
    setAutoOpenTarget,
    setResetOpen,
    setUndoToast,
    undoToast,
    upgradeNotice,
  }
}
