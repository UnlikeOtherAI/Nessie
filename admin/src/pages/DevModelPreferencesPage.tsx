import { useCallback, useRef } from 'react'
import { arrayMove } from '@dnd-kit/sortable'
import {
  isDevModelRowComplete,
  ownRecordLookup,
  type DevModelPreferenceRow,
} from '@nessie/schemas/dev-model-preferences'
import { useTranslation } from 'react-i18next'

import { AvailableModelsSection } from '../components/features/dev/model-preferences/AvailableModelsSection'
import { PriorityTableSection } from '../components/features/dev/model-preferences/PriorityTableSection'
import { PromptPreviewSection } from '../components/features/dev/model-preferences/PromptPreviewSection'
import { ResetDefaultsDialog } from '../components/features/dev/model-preferences/ResetDefaultsDialog'
import {
  useDevModelPreferencesPageTools,
} from '../components/features/dev/model-preferences/useDevModelPreferencesPageTools'
import {
  newDevModelRowId,
  useDevModelPreferencesState,
  type DevModelPreferencesFixtureProps,
} from '../components/features/dev/model-preferences/useDevModelPreferencesState'
import { Button } from '../components/primitives/Button'
import { Icon } from '../components/primitives/icons'
import { Notice } from '../components/primitives/Notice'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'

export type { DevModelPreferencesFixtureProps }

export const DevModelPreferencesPage = ({
  fixture,
}: {
  fixture?: DevModelPreferencesFixtureProps
} = {}) => {
  const { t } = useTranslation('dev')
  const { t: common } = useTranslation('common')
  const rootRef = useRef<HTMLDivElement>(null)
  const state = useDevModelPreferencesState(fixture)

  const focusRowControl = (rowId: string, focusKey: 'grip' | 'up' | 'down') => {
    window.requestAnimationFrame(() => {
      const root = rootRef.current
      if (!root) return
      const order: Array<'grip' | 'up' | 'down' | 'model'> = focusKey === 'up'
        ? ['up', 'down', 'grip', 'model']
        : focusKey === 'down'
          ? ['down', 'up', 'grip', 'model']
          : ['grip', 'up', 'down', 'model']
      for (const key of order) {
        const el = root.querySelector<HTMLElement>(`[data-row-focus="${key}:${rowId}"]`)
        const disabled = Boolean(el && 'disabled' in el && (el as HTMLButtonElement).disabled)
        if (el && !disabled && el.offsetParent !== null) {
          el.focus({ preventScroll: true })
          return
        }
      }
    })
  }

  const handleMoveRow = useCallback((rowId: string, delta: -1 | 1, focusKey: 'grip' | 'up' | 'down') => {
    const from = state.rows.findIndex((r) => r.id === rowId)
    const to = from + delta
    if (from < 0 || to < 0 || to >= state.rows.length) return
    const next = arrayMove(state.rows, from, to)
    state.commitRows(next)
    const moved = state.rows[from]!
    const name = ownRecordLookup(state.knownBySlug, moved.modelSlug)?.displayName
      || moved.modelSlug
      || t('modelPreferences.reorder.newRow')
    state.announce(t('modelPreferences.reorder.moved', { name, priority: to + 1, total: next.length }))
    focusRowControl(rowId, focusKey)
  }, [state, t])

  useDevModelPreferencesPageTools(rootRef, {
    canEdit: state.canEdit,
    corrupt: state.corrupt,
    revision: state.revision,
    rows: state.rows,
    availableModels: state.availableModels,
    knownBySlug: state.knownBySlug,
    compiled: state.compiled,
    addRow: async (input) => state.saveImmediate((latestRows) => ({
      rows: [
        ...latestRows.filter(isDevModelRowComplete),
        {
          id: newDevModelRowId(),
          presetKey: null,
          presetVersion: null,
          editedFromDefault: false,
          ...input,
        },
      ],
    })),
    updateRow: async (rowId, patch) => state.saveImmediate((latestRows) => {
      const target = latestRows.find((row) => row.id === rowId)
      if (!target) throw new Error('Row not found.')
      const updated: DevModelPreferenceRow = { ...target, ...patch }
      if (!isDevModelRowComplete(updated)) {
        throw new Error('Row must contain a visible modelSlug and work type.')
      }
      const next = latestRows
        .map((row) => (row.id === rowId ? updated : row))
        .filter(isDevModelRowComplete)
      return { rows: next }
    }),
    reorderRow: async (rowId, toPriority) => state.saveImmediate((latestRows) => {
      const from = latestRows.findIndex((r) => r.id === rowId)
      if (from < 0) throw new Error('Row not found.')
      const to = Math.max(0, Math.min(latestRows.length - 1, toPriority - 1))
      const reordered = arrayMove([...latestRows], from, to)
      return { rows: reordered.filter(isDevModelRowComplete) }
    }),
    deleteRow: async (rowId) => state.saveImmediate((latestRows) => {
      if (!latestRows.some((r) => r.id === rowId)) throw new Error('Row not found.')
      return { rows: latestRows.filter((r) => r.id !== rowId).filter(isDevModelRowComplete) }
    }),
    resetDefaults: async (removeCustomRows) => state.saveImmediate({ resetToDefaults: { removeCustomRows } }),
  })

  const customRowCount = state.rows.filter((r) => !r.presetKey).length
  const loadFailed = !fixture && state.query.isError
  // A failed first read says nothing about the team's computers or permissions.
  // Keep the existing table and any edits on screen if a refresh fails.
  const showPreferences = state.isLoading || Boolean(state.serverData)

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="dev-model-preferences-page" ref={rootRef}>
      <ScreenHeader
        actions={state.canEdit && !state.isLoading && !state.corrupt ? [{
          id: 'add-row',
          icon: 'plus',
          label: t('modelPreferences.actions.addRow'),
          onSelect: () => state.addEmptyRow(undefined, 'model'),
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
            {state.serverData && !state.isLoading && !state.canEdit ? ` ${t('modelPreferences.readOnlyLead')}` : ''}
          </p>

          {loadFailed ? (
            <Notice className="flex flex-wrap items-center justify-between gap-3" role="alert" tone="danger">
              {t('modelPreferences.loadError')}
              <Button disabled={state.query.isFetching} onClick={() => void state.query.refetch()}>
                {common('retry')}
              </Button>
            </Notice>
          ) : null}

          {!state.isLoading && state.corrupt ? (
            <Notice role="alert" tone="danger">
              <div className="flex flex-wrap items-center justify-between gap-3" data-testid="dev-model-prefs-corrupt-notice">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-semibold">{t('modelPreferences.corrupt.title')}</p>
                  <p>
                    {state.canEdit
                      ? t('modelPreferences.corrupt.body')
                      : t('modelPreferences.corrupt.readOnlyBody')}
                  </p>
                </div>
                {state.canEdit ? (
                  <button
                    className="inline-flex h-11 md:h-9 items-center justify-center rounded-lg border border-current bg-[color:var(--panel)] px-3 text-sm font-semibold text-[color:var(--tx)] hover:border-[color:var(--border-strong)] disabled:opacity-50"
                    data-testid="dev-model-prefs-corrupt-reset-btn"
                    disabled={state.recoveringCorrupt}
                    onClick={() => { void state.handleRecoverCorrupt() }}
                    type="button"
                  >
                    {state.recoveringCorrupt
                      ? t('modelPreferences.corrupt.resetting')
                      : t('modelPreferences.corrupt.resetAction')}
                  </button>
                ) : null}
              </div>
            </Notice>
          ) : null}

          {!state.isLoading && !state.corrupt && state.pendingConflict ? (
            <Notice role="status" tone="warning">
              <div className="flex flex-wrap items-center justify-between gap-3" data-testid="dev-model-prefs-conflict-notice">
                <div className="min-w-0 flex-1">
                  <strong>{t('modelPreferences.save.conflict')}.</strong>{' '}
                  {t('modelPreferences.save.conflictBody')}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    className="inline-flex h-11 md:h-8 items-center justify-center rounded-lg bg-[color:var(--accent)] px-3 text-sm font-semibold text-[color:var(--on-accent)]"
                    data-testid="dev-model-prefs-conflict-reapply"
                    onClick={state.handleReapplyConflict}
                    type="button"
                  >
                    {t('modelPreferences.save.reapply')}
                  </button>
                  <button
                    className="inline-flex h-11 md:h-8 items-center justify-center rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] px-3 text-sm font-semibold text-[color:var(--tx)]"
                    data-testid="dev-model-prefs-conflict-discard"
                    onClick={state.handleDismissConflict}
                    type="button"
                  >
                    {t('modelPreferences.save.discard')}
                  </button>
                </div>
              </div>
            </Notice>
          ) : null}

          {!state.isLoading && !state.corrupt && state.upgradeNotice ? (
            <Notice role="status" tone="info">
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 shrink-0"><Icon name="circleInfo" size="sm" /></span>
                <div className="min-w-0 flex-1">
                  <strong>
                    {t('modelPreferences.upgradeNotice.title', {
                      count: state.upgradeNotice.upgradedKeys.length,
                      version: state.upgradeNotice.toVersion,
                    })}
                  </strong>{' '}
                  {t('modelPreferences.upgradeNotice.body')}
                </div>
                <button
                  aria-label={t('modelPreferences.actions.dismiss')}
                  className="inline-grid h-8 w-8 shrink-0 place-items-center rounded-md hover:bg-[color:var(--overlay-weak)]"
                  onClick={state.handleDismissUpgrade}
                  type="button"
                >
                  <Icon name="x" size="xs" />
                </button>
              </div>
            </Notice>
          ) : null}

          {!state.isLoading && !state.corrupt && state.droppedCustomRowsNotice.length > 0 ? (
            <Notice role="status" tone="warning">
              <div className="flex items-start gap-2.5" data-testid="dev-model-prefs-dropped-rows-notice">
                <span className="mt-0.5 shrink-0"><Icon name="triangleAlert" size="sm" /></span>
                <div className="min-w-0 flex-1 space-y-1">
                  <p>
                    <strong>
                      {t('modelPreferences.resetDroppedNotice.title', {
                        count: state.droppedCustomRowsNotice.length,
                      })}
                    </strong>{' '}
                    {t('modelPreferences.resetDroppedNotice.body')}
                  </p>
                  <ul className="list-disc space-y-0.5 pl-4 text-xs">
                    {state.droppedCustomRowsNotice.map((item) => {
                      const matchedModel = item.modelSlug
                        ? state.availableModels.find((m) => m.slug === item.modelSlug)
                        : undefined
                      const modelLabel = matchedModel?.displayName
                        || item.modelSlug
                        || t('modelPreferences.resetDroppedNotice.unnamedModel')
                      const workTypeLabel = item.workTypeKey
                        ? t(`modelPreferences.workTypes.${item.workTypeKey}`)
                        : (item.workTypeCustom || t('modelPreferences.resetDroppedNotice.unnamedWorkType'))
                      const reasonLabel = t(`modelPreferences.resetDroppedNotice.reasons.${item.reasonCode}`)
                      return (
                        <li key={item.id}>
                          {t('modelPreferences.resetDroppedNotice.item', {
                            model: modelLabel,
                            reason: reasonLabel,
                            workType: workTypeLabel,
                          })}
                        </li>
                      )
                    })}
                  </ul>
                </div>
                <button
                  aria-label={t('modelPreferences.actions.dismiss')}
                  className="inline-grid h-8 w-8 shrink-0 place-items-center rounded-md hover:bg-[color:var(--overlay-weak)]"
                  data-testid="dev-model-prefs-dismiss-dropped-rows"
                  onClick={state.handleDismissDroppedCustomRows}
                  type="button"
                >
                  <Icon name="x" size="xs" />
                </button>
              </div>
            </Notice>
          ) : null}

          {showPreferences ? (
            <AvailableModelsSection
              canEdit={state.canEdit && !state.corrupt}
              connectedComputers={state.connectedComputers}
              discoveryIncomplete={state.discoveryIncomplete}
              loading={state.isLoading}
              models={state.availableModels}
              onAddForModel={state.handleAddForModel}
            />
          ) : null}

          {showPreferences && !state.corrupt ? (
            <PriorityTableSection
              autoOpenTarget={state.autoOpenTarget}
              canEdit={state.canEdit}
              conflictMessage={state.pendingConflict ? t('modelPreferences.save.conflict') : null}
              loading={state.isLoading}
              models={state.availableModels}
              noComputers={state.noComputers}
              onBlurNotes={() => state.flushRest()}
              onChangeEffort={state.handleChangeEffort}
              onChangeMaxEffort={state.handleChangeMaxEffort}
              onChangeNotes={state.handleChangeNotes}
              onClearAutoOpen={() => state.setAutoOpenTarget(null)}
              onDeleteRow={state.handleDeleteRow}
              onDragReorder={state.handleDragReorder}
              onDuplicateRow={state.handleDuplicateRow}
              onFixStaleEffort={state.handleFixStaleEffort}
              onMoveRow={handleMoveRow}
              onOpenReset={() => state.setResetOpen(true)}
              onResetRow={state.handleResetRow}
              onRetrySave={state.retrySave}
              onSelectModel={state.handleSelectModel}
              onSelectWorkType={state.handleSelectWorkType}
              rows={state.rows}
              saveError={state.saveError instanceof Error ? state.saveError.message : null}
              saveState={state.effectiveSaveState}
            />
          ) : null}

          {state.serverData && !state.isLoading && !state.corrupt ? (
            <PromptPreviewSection compiled={state.compiled} onAnnounce={state.announce} />
          ) : null}
        </div>
      </PageBody>

      <ResetDefaultsDialog
        customRowCount={customRowCount}
        defaultsVersion={state.serverData?.defaultsVersion ?? 1}
        onCancel={() => state.setResetOpen(false)}
        onConfirm={state.handleConfirmReset}
        open={state.resetOpen}
      />

      {state.undoToast ? (
        <div
          className="fixed bottom-5 left-1/2 z-[var(--layer-tooltip)] flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-3.5 rounded-[10px] bg-[color:var(--tx)] px-3.5 py-2.5 text-sm text-[color:var(--main)] shadow-lg"
          role="status"
        >
          <span>{state.undoToast.text}</span>
          <button
            className="font-bold underline underline-offset-2"
            onClick={() => {
              state.commitRows(state.undoToast!.before)
              state.setUndoToast(null)
            }}
            type="button"
          >
            {t('modelPreferences.actions.undo')}
          </button>
        </div>
      ) : null}

      <div aria-live="polite" className="sr-only">{state.announcement}</div>
    </div>
  )
}
