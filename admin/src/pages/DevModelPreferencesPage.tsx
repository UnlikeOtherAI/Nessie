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

import { AvailableModelsSection } from '../components/features/dev/model-preferences/AvailableModelsSection'
import { PriorityTableSection } from '../components/features/dev/model-preferences/PriorityTableSection'
import { PromptPreviewSection } from '../components/features/dev/model-preferences/PromptPreviewSection'
import { ResetDefaultsDialog } from '../components/features/dev/model-preferences/ResetDefaultsDialog'
import { useDevModelPreferencesPageTools } from '../components/features/dev/model-preferences/useDevModelPreferencesPageTools'
import { Icon } from '../components/primitives/icons'
import { Notice } from '../components/primitives/Notice'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useDevModelPreferences, useSaveDevModelPreferences } from '../facades/dev/model-preferences'
import { useAutosave, type AutosaveState } from '../hooks/useAutosave'

const newRowId = () => `custom:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

const extractConflictView = (error: unknown): DevModelPreferencesResponse | null => {
  if (!error || typeof error !== 'object') return null
  const err = error as {
    status?: number
    details?: { current?: DevModelPreferencesResponse }
    body?: { error?: { current?: DevModelPreferencesResponse } }
  }
  if (err.status !== 409) return null
  return err.details?.current ?? err.body?.error?.current ?? null
}

type UndoToast = { text: string; before: DevModelPreferenceRow[] }

export type DevModelPreferencesFixtureProps = {
  initialData?: DevModelPreferencesResponse
  loading?: boolean
  initialSaveState?: AutosaveState
  initialConflict?: boolean
  initialResetOpen?: boolean
  onSaveOverride?: (body: DevModelPreferencesUpdateBody) => Promise<DevModelPreferencesResponse>
}

export const DevModelPreferencesPage = ({
  fixture,
}: {
  fixture?: DevModelPreferencesFixtureProps
} = {}) => {
  const { t } = useTranslation('dev')
  const query = useDevModelPreferences(!fixture)
  const mutation = useSaveDevModelPreferences()
  const rootRef = useRef<HTMLDivElement>(null)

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
  const syncedRevision = useRef<number | null>(serverData ? serverData.revision : null)
  const undoTimer = useRef<number | null>(null)

  useEffect(() => {
    if (!serverData) return
    if (syncedRevision.current === serverData.revision && rows.length > 0) return
    syncedRevision.current = serverData.revision
    setRows(serverData.rows)
    setRevision(serverData.revision)
    setUpgradeNotice(serverData.upgradeNotice)
    setServerCompiled(serverData.compiled)
  }, [rows.length, serverData])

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
  const noComputers = connectedComputers === 0 && availableModels.length === 0

  const sendUpdate = useCallback(async (patch: DevModelPreferencesUpdateBody) => {
    if (patch.rows && !patch.rows.some(isDevModelRowComplete) && patch.rows.length > 0) {
      return false
    }
    const payload: DevModelPreferencesUpdateBody = {
      ...patch,
      expectedRevision: revision,
    }
    const next = fixture?.onSaveOverride
      ? await fixture.onSaveOverride(payload)
      : fixture
        ? {
          ...(serverData!),
          revision: revision + 1,
          rows: patch.resetToDefaults
            ? [
              ...createDefaultDevModelRows(serverData?.defaultsVersion ?? 1),
              ...(patch.resetToDefaults.removeCustomRows ? [] : rows.filter((r) => !r.presetKey)),
            ]
            : (patch.rows ?? rows),
          upgradeNotice: patch.dismissUpgradeNotice ? null : upgradeNotice,
          compiled: compileDevModelPreferencesPrompt(
            patch.resetToDefaults
              ? [
                ...createDefaultDevModelRows(serverData?.defaultsVersion ?? 1),
                ...(patch.resetToDefaults.removeCustomRows ? [] : rows.filter((r) => !r.presetKey)),
              ]
              : (patch.rows ?? rows),
            knownBySlug,
          ),
        }
        : await mutation.mutateAsync(payload)

    syncedRevision.current = next.revision
    setRevision(next.revision)
    setRows(next.rows)
    setUpgradeNotice(next.upgradeNotice)
    setServerCompiled(next.compiled)
    setConflictMsg(null)
    return true
  }, [fixture, knownBySlug, mutation, revision, rows, serverData, upgradeNotice])

  const autosave = useAutosave<DevModelPreferencesUpdateBody>(sendUpdate, (_patch, error) => {
    const conflict = extractConflictView(error)
    if (conflict) {
      syncedRevision.current = conflict.revision
      setRevision(conflict.revision)
      setRows(conflict.rows)
      setUpgradeNotice(conflict.upgradeNotice)
      setServerCompiled(conflict.compiled)
      setConflictMsg(t('modelPreferences.save.conflict'))
      announce(t('modelPreferences.save.conflict'))
    }
  })

  const effectiveSaveState: AutosaveState = fixture?.initialSaveState && autosave.state === 'idle'
    ? fixture.initialSaveState
    : autosave.state

  // Uses the server compiler output when synced, or the exact shared compiler during local drafts.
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
    if (defer) autosave.saveAfterRest({ rows: persistable })
    else autosave.save({ rows: persistable })
  }, [autosave])

  const addEmptyRow = useCallback((prefill?: Partial<DevModelPreferenceRow>, openPicker: 'model' | 'work' = 'model') => {
    const draft: DevModelPreferenceRow = {
      id: newRowId(),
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

  const focusRowControl = (rowId: string, focusKey: 'grip' | 'up' | 'down') => {
    window.requestAnimationFrame(() => {
      const target = rootRef.current?.querySelector<HTMLElement>(`[data-row-focus="${focusKey}:${rowId}"]`)
      if (target && !(target as HTMLButtonElement).disabled) {
        target.focus({ preventScroll: true })
        return
      }
      rootRef.current?.querySelector<HTMLElement>(`[data-row-focus="grip:${rowId}"]`)?.focus({ preventScroll: true })
    })
  }

  const handleMoveRow = useCallback((rowId: string, delta: -1 | 1, focusKey: 'grip' | 'up' | 'down') => {
    const from = rows.findIndex((r) => r.id === rowId)
    const to = from + delta
    if (from < 0 || to < 0 || to >= rows.length) return
    const next = arrayMove(rows, from, to)
    commitRows(next)
    const moved = rows[from]!
    const name = knownBySlug[moved.modelSlug]?.displayName || moved.modelSlug || t('modelPreferences.reorder.newRow')
    announce(t('modelPreferences.reorder.moved', { name, priority: to + 1, total: next.length }))
    focusRowControl(rowId, focusKey)
  }, [announce, commitRows, knownBySlug, rows, t])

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
    const next = rows.map((row) => {
      if (row.id !== rowId) return row
      const nextEffort = effortForChangedModel(row.effort, row.maxEffort, levels)
      return { ...row, modelSlug: slug, effort: nextEffort.effort, maxEffort: nextEffort.maxEffort }
    })
    commitRows(next)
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
      id: newRowId(),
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
    const next = rows.map((row) => row.id === rowId ? {
      ...row,
      editedFromDefault: false,
      modelSlug: preset.modelSlug,
      workTypeKey: preset.workTypeKey,
      workTypeCustom: '',
      effort: preset.effort,
      maxEffort: preset.maxEffort,
      notes: preset.notes,
    } : row)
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

  useDevModelPreferencesPageTools(rootRef, {
    canEdit,
    revision,
    rows,
    availableModels,
    compiled,
    addRow: async (input) => {
      const next: DevModelPreferenceRow[] = [
        ...rows,
        {
          id: newRowId(),
          presetKey: null,
          presetVersion: null,
          editedFromDefault: false,
          ...input,
        },
      ]
      commitRows(next)
    },
    updateRow: async (rowId, patch) => {
      const next = rows.map((row) => (row.id === rowId ? { ...row, ...patch } : row))
      commitRows(next)
    },
    reorderRow: async (rowId, toPriority) => {
      const from = rows.findIndex((r) => r.id === rowId)
      const to = Math.max(0, Math.min(rows.length - 1, toPriority - 1))
      if (from < 0 || from === to) return
      commitRows(arrayMove(rows, from, to))
    },
    deleteRow: async (rowId) => { handleDeleteRow(rowId) },
    resetDefaults: async (removeCustomRows) => { handleConfirmReset(removeCustomRows) },
  })

  const customRowCount = rows.filter((r) => !r.presetKey).length

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="dev-model-preferences-page" ref={rootRef}>
      <ScreenHeader
        actions={canEdit && !isLoading ? [{
          id: 'add-row',
          icon: 'plus',
          label: t('modelPreferences.actions.addRow'),
          onSelect: () => addEmptyRow(undefined, 'model'),
          primary: true,
          priority: 1,
        }] : undefined}
        leading={<Icon name="listOrdered" />}
        title={t('modelPreferences.title')}
      />
      <PageBody>
        <div className="grid min-w-0 gap-8">
          <p className="max-w-[78ch] text-sm text-[color:var(--tx2)]">
            {t('modelPreferences.lead')}
            {!isLoading && !canEdit ? ` ${t('modelPreferences.readOnlyLead')}` : ''}
          </p>

          {!isLoading && query.isError && !fixture ? (
            <Notice role="alert" tone="danger">
              {t('modelPreferences.loadError')}
            </Notice>
          ) : null}

          {!isLoading && upgradeNotice ? (
            <Notice role="status" tone="info">
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 shrink-0"><Icon name="circleInfo" size="sm" /></span>
                <div className="min-w-0 flex-1">
                  <strong>
                    {t('modelPreferences.upgradeNotice.title', {
                      count: upgradeNotice.upgradedKeys.length,
                      version: upgradeNotice.toVersion,
                    })}
                  </strong>{' '}
                  {t('modelPreferences.upgradeNotice.body')}
                </div>
                <button
                  aria-label={t('modelPreferences.actions.dismiss')}
                  className="inline-grid h-8 w-8 shrink-0 place-items-center rounded-md hover:bg-[color:var(--overlay-weak)]"
                  onClick={handleDismissUpgrade}
                  type="button"
                >
                  <Icon name="x" size="xs" />
                </button>
              </div>
            </Notice>
          ) : null}

          <AvailableModelsSection
            canEdit={canEdit}
            connectedComputers={connectedComputers}
            loading={isLoading}
            models={availableModels}
            onAddForModel={handleAddForModel}
          />

          <PriorityTableSection
            autoOpenTarget={autoOpenTarget}
            canEdit={canEdit}
            conflictMessage={conflictMsg}
            loading={isLoading}
            models={availableModels}
            noComputers={noComputers}
            onBlurNotes={() => autosave.flush()}
            onChangeEffort={handleChangeEffort}
            onChangeMaxEffort={handleChangeMaxEffort}
            onChangeNotes={handleChangeNotes}
            onClearAutoOpen={() => setAutoOpenTarget(null)}
            onDeleteRow={handleDeleteRow}
            onDragReorder={handleDragReorder}
            onDuplicateRow={handleDuplicateRow}
            onFixStaleEffort={handleFixStaleEffort}
            onMoveRow={handleMoveRow}
            onOpenReset={() => setResetOpen(true)}
            onResetRow={handleResetRow}
            onRetrySave={() => autosave.retry()}
            onSelectModel={handleSelectModel}
            onSelectWorkType={handleSelectWorkType}
            rows={rows}
            saveError={autosave.error instanceof Error ? autosave.error.message : null}
            saveState={effectiveSaveState}
          />

          {!isLoading ? (
            <PromptPreviewSection compiled={compiled} onAnnounce={announce} />
          ) : null}
        </div>
      </PageBody>

      <ResetDefaultsDialog
        customRowCount={customRowCount}
        defaultsVersion={serverData?.defaultsVersion ?? 1}
        onCancel={() => setResetOpen(false)}
        onConfirm={handleConfirmReset}
        open={resetOpen}
      />

      {undoToast ? (
        <div
          className="fixed bottom-5 left-1/2 z-[var(--layer-tooltip)] flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-3.5 rounded-[10px] bg-[color:var(--tx)] px-3.5 py-2.5 text-sm text-[color:var(--main)] shadow-lg"
          role="status"
        >
          <span>{undoToast.text}</span>
          <button
            className="font-bold underline underline-offset-2"
            onClick={() => {
              commitRows(undoToast.before)
              setUndoToast(null)
            }}
            type="button"
          >
            {t('modelPreferences.actions.undo')}
          </button>
        </div>
      ) : null}

      <div aria-live="polite" className="sr-only">{announcement}</div>
    </div>
  )
}
