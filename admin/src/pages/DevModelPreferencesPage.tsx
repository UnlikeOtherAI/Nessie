import { useCallback, useRef } from 'react'
import { arrayMove } from '@dnd-kit/sortable'
import { isDevModelRowComplete, type DevModelPreferenceRow } from '@nessie/schemas/dev-model-preferences'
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
    const name = state.knownBySlug[moved.modelSlug]?.displayName
      || moved.modelSlug
      || t('modelPreferences.reorder.newRow')
    state.announce(t('modelPreferences.reorder.moved', { name, priority: to + 1, total: next.length }))
    focusRowControl(rowId, focusKey)
  }, [state, t])

  useDevModelPreferencesPageTools(rootRef, {
    canEdit: state.canEdit,
    revision: state.revision,
    rows: state.rows,
    availableModels: state.availableModels,
    knownBySlug: state.knownBySlug,
    compiled: state.compiled,
    addRow: async (input) => {
      const next: DevModelPreferenceRow[] = [
        ...state.rows.filter(isDevModelRowComplete),
        {
          id: newDevModelRowId(),
          presetKey: null,
          presetVersion: null,
          editedFromDefault: false,
          ...input,
        },
      ]
      return state.saveImmediate({ rows: next })
    },
    updateRow: async (rowId, patch) => {
      const next = state.rows
        .map((row) => (row.id === rowId ? { ...row, ...patch } : row))
        .filter(isDevModelRowComplete)
      return state.saveImmediate({ rows: next })
    },
    reorderRow: async (rowId, toPriority) => {
      const from = state.rows.findIndex((r) => r.id === rowId)
      const to = Math.max(0, Math.min(state.rows.length - 1, toPriority - 1))
      const reordered = from >= 0 ? arrayMove(state.rows, from, to) : state.rows
      return state.saveImmediate({ rows: reordered.filter(isDevModelRowComplete) })
    },
    deleteRow: async (rowId) => {
      const next = state.rows.filter((r) => r.id !== rowId).filter(isDevModelRowComplete)
      return state.saveImmediate({ rows: next })
    },
    resetDefaults: async (removeCustomRows) => state.saveImmediate({ resetToDefaults: { removeCustomRows } }),
  })

  const customRowCount = state.rows.filter((r) => !r.presetKey).length

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="dev-model-preferences-page" ref={rootRef}>
      <ScreenHeader
        actions={state.canEdit && !state.isLoading ? [{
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
            {!state.isLoading && !state.canEdit ? ` ${t('modelPreferences.readOnlyLead')}` : ''}
          </p>

          {!state.isLoading && state.query.isError && !fixture ? (
            <Notice role="alert" tone="danger">
              {t('modelPreferences.loadError')}
            </Notice>
          ) : null}

          {!state.isLoading && state.upgradeNotice ? (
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

          <AvailableModelsSection
            canEdit={state.canEdit}
            connectedComputers={state.connectedComputers}
            discoveryIncomplete={state.discoveryIncomplete}
            loading={state.isLoading}
            models={state.availableModels}
            onAddForModel={state.handleAddForModel}
          />

          <PriorityTableSection
            autoOpenTarget={state.autoOpenTarget}
            canEdit={state.canEdit}
            conflictMessage={state.conflictMsg}
            loading={state.isLoading}
            models={state.availableModels}
            noComputers={state.noComputers}
            onBlurNotes={() => state.autosave.flush()}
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
            onRetrySave={() => state.autosave.retry()}
            onSelectModel={state.handleSelectModel}
            onSelectWorkType={state.handleSelectWorkType}
            rows={state.rows}
            saveError={state.autosave.error instanceof Error ? state.autosave.error.message : null}
            saveState={state.effectiveSaveState}
          />

          {!state.isLoading ? (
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
