import { useMemo } from 'react'
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable'
import {
  findCrossVendorReviewHint,
  type DevModelAvailable,
  type DevModelPreferenceRow,
  type DevModelWorkTypePresetKey,
} from '@nessie/schemas/dev-model-preferences'
import { useTranslation } from 'react-i18next'

import type { AutosaveState } from '../../../../hooks/useAutosave'
import { Pill } from '../../../primitives/Pill'
import { SaveStatus } from '../../../shared/SaveStatus'
import { PriorityRowItem } from './PriorityRowItem'

export const PriorityTableSection = ({
  loading,
  rows,
  models,
  canEdit,
  noComputers,
  saveState,
  saveError,
  conflictMessage,
  autoOpenTarget,
  onClearAutoOpen,
  onRetrySave,
  onOpenReset,
  onDragReorder,
  onMoveRow,
  onSelectModel,
  onSelectWorkType,
  onChangeEffort,
  onChangeMaxEffort,
  onFixStaleEffort,
  onChangeNotes,
  onBlurNotes,
  onDuplicateRow,
  onResetRow,
  onDeleteRow,
}: {
  loading: boolean
  rows: readonly DevModelPreferenceRow[]
  models: readonly DevModelAvailable[]
  canEdit: boolean
  noComputers: boolean
  saveState: AutosaveState
  saveError: string | null
  conflictMessage: string | null
  autoOpenTarget: { rowId: string; picker: 'model' | 'work' } | null
  onClearAutoOpen: () => void
  onRetrySave: () => void
  onOpenReset: () => void
  onDragReorder: (activeId: string, overId: string) => void
  onMoveRow: (rowId: string, delta: -1 | 1, focusKey: 'grip' | 'up' | 'down') => void
  onSelectModel: (rowId: string, slug: string) => void
  onSelectWorkType: (rowId: string, choice: { key: DevModelWorkTypePresetKey | null; custom: string }) => void
  onChangeEffort: (rowId: string, effort: string) => void
  onChangeMaxEffort: (rowId: string, maxEffort: string | null) => void
  onFixStaleEffort: (rowId: string) => void
  onChangeNotes: (rowId: string, notes: string) => void
  onBlurNotes: () => void
  onDuplicateRow: (rowId: string) => void
  onResetRow: (rowId: string) => void
  onDeleteRow: (rowId: string) => void
}) => {
  const { t } = useTranslation('dev')
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const knownBySlug = useMemo(
    () => Object.fromEntries(models.map((m) => [m.slug, m])),
    [models],
  )
  const existingCustomTypes = useMemo(
    () => [
      ...new Set(
        rows
          .filter((r) => r.workTypeKey === null && r.workTypeCustom.trim())
          .map((r) => r.workTypeCustom.trim()),
      ),
    ],
    [rows],
  )
  const reviewHint = useMemo(() => findCrossVendorReviewHint(rows, knownBySlug), [knownBySlug, rows])
  const rowIds = useMemo(() => rows.map((r) => r.id), [rows])

  const headerCells = (
    <thead className="hidden @[1040px]:table-header-group">
      <tr className="border-b border-[color:var(--sep)] bg-[color:var(--main-hover)] text-left text-xs font-semibold text-[color:var(--tx3)]">
        <th className="w-[78px] py-2 pl-2.5 pr-3">{t('modelPreferences.columns.priority')}</th>
        <th className="w-[184px] @[1200px]:w-[216px] @[1440px]:w-[236px] px-3 py-2">{t('modelPreferences.columns.model')}</th>
        <th className="w-[184px] @[1200px]:w-[216px] @[1440px]:w-[236px] px-3 py-2">{t('modelPreferences.columns.workType')}</th>
        <th className="w-[248px] @[1200px]:w-[264px] px-3 py-2">{t('modelPreferences.columns.effort')}</th>
        <th className="px-3 py-2">{t('modelPreferences.columns.notes')}</th>
        <th className="w-[112px] px-3 py-2">{t('modelPreferences.columns.source')}</th>
        <th className="w-10 px-2 py-2"><span className="sr-only">{t('modelPreferences.columns.actions')}</span></th>
      </tr>
    </thead>
  )

  if (loading) {
    return (
      <section aria-busy="true" className="grid gap-2">
        <div className="flex min-h-9 items-center">
          <h2 className="text-[15px] font-semibold text-[color:var(--tx)]">{t('modelPreferences.table.title')}</h2>
        </div>
        <div className="overflow-hidden rounded-[14px] border border-[color:var(--sep)] bg-[color:var(--panel)]">
          <table className="w-full border-collapse text-sm">
            {headerCells}
            <tbody>
              {Array.from({ length: 6 }, (_, index) => (
                <tr className="border-t border-[color:var(--sep)] first:border-t-0" key={index}>
                  {[40, 120, 110, 90, 200, 70].map((width, cellIndex) => (
                    <td className="px-4 py-3.5" key={cellIndex}>
                      <div
                        className="h-3 max-w-[80%] animate-pulse rounded bg-[color:var(--overlay)]"
                        style={{ width }}
                      />
                    </td>
                  ))}
                  <td />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    )
  }

  return (
    <section className="grid gap-2" data-testid="dev-model-prefs-table-section">
      <div className="sticky top-0 z-[var(--layer-stack)] flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2 bg-[color:var(--main)] py-2">
        <h2 className="text-[15px] font-semibold text-[color:var(--tx)]">{t('modelPreferences.table.title')}</h2>
        <span className="text-[13px] text-[color:var(--tx3)]">{t('modelPreferences.table.subtitle')}</span>
        <div className="ml-auto flex w-full items-center justify-between gap-3 md:w-auto md:justify-end">
          {canEdit ? (
            conflictMessage ? (
              <span className="text-xs text-[color:var(--tx3)]" role="status">{conflictMessage}</span>
            ) : (
              <SaveStatus automatic error={saveError} onRetry={onRetrySave} state={saveState} />
            )
          ) : null}
          {canEdit ? (
            <button
              className="inline-flex h-11 md:h-8 items-center justify-center rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] px-2.5 text-sm font-semibold text-[color:var(--tx)] hover:border-[color:var(--border-strong)]"
              data-testid="dev-model-prefs-reset-btn"
              onClick={onOpenReset}
              type="button"
            >
              {t('modelPreferences.actions.resetDefaults')}
            </button>
          ) : null}
        </div>
      </div>

      <div className="@container overflow-hidden rounded-[14px] border border-[color:var(--sep)] bg-[color:var(--panel)]">
        <DndContext
          collisionDetection={closestCenter}
          onDragEnd={({ active, over }) => {
            if (over && active.id !== over.id) onDragReorder(String(active.id), String(over.id))
          }}
          sensors={sensors}
        >
          <SortableContext items={rowIds} strategy={verticalListSortingStrategy}>
            <table className="block w-full border-collapse text-sm @[1040px]:table @[1040px]:table-fixed">
              {headerCells}
              {rows.map((row, index) => (
                <PriorityRowItem
                  canEdit={canEdit}
                  existingCustomTypes={existingCustomTypes}
                  index={index}
                  key={row.id}
                  knownBySlug={knownBySlug}
                  models={models}
                  noComputers={noComputers}
                  onBlurNotes={onBlurNotes}
                  onChangeEffort={(effort) => onChangeEffort(row.id, effort)}
                  onChangeMaxEffort={(max) => onChangeMaxEffort(row.id, max)}
                  onChangeNotes={(notes) => onChangeNotes(row.id, notes)}
                  onClearAutoOpen={onClearAutoOpen}
                  onDelete={() => onDeleteRow(row.id)}
                  onDuplicate={() => onDuplicateRow(row.id)}
                  onFixStaleEffort={() => onFixStaleEffort(row.id)}
                  onMove={(delta, focusKey) => onMoveRow(row.id, delta, focusKey)}
                  onResetRow={() => onResetRow(row.id)}
                  onSelectModel={(slug) => onSelectModel(row.id, slug)}
                  onSelectWorkType={(choice) => onSelectWorkType(row.id, choice)}
                  openPickerOnMount={autoOpenTarget?.rowId === row.id ? autoOpenTarget.picker : null}
                  reviewHint={reviewHint}
                  row={row}
                  total={rows.length}
                />
              ))}
            </table>
          </SortableContext>
        </DndContext>
      </div>

      <details className="mt-1 text-[13px] text-[color:var(--tx2)]">
        <summary className="w-max cursor-pointer py-2 text-[color:var(--tx3)] md:py-0">
          {t('modelPreferences.legend.summary')}
        </summary>
        <dl className="mt-2.5 grid grid-cols-1 gap-y-2 md:grid-cols-[max-content_1fr] md:gap-x-3.5 md:gap-y-1.5">
          <dt><Pill radius="chip" size="sm" tone="success">{t('modelPreferences.badges.live')}</Pill></dt>
          <dd className="max-w-[72ch]">{t('modelPreferences.legend.live')}</dd>
          <dt><Pill radius="chip" size="sm" tone="outline">{t('modelPreferences.badges.alias')}</Pill></dt>
          <dd className="max-w-[72ch]">{t('modelPreferences.legend.alias')}</dd>
          <dt><Pill radius="chip" size="sm" tone="warning">{t('modelPreferences.badges.customSlug')}</Pill></dt>
          <dd className="max-w-[72ch]">{t('modelPreferences.legend.customSlug')}</dd>
          <dt><Pill size="sm" tone="muted">{t('modelPreferences.badges.default')}</Pill></dt>
          <dd className="max-w-[72ch]">{t('modelPreferences.legend.default')}</dd>
          <dt><Pill size="sm" tone="accent">{t('modelPreferences.badges.edited')}</Pill></dt>
          <dd className="max-w-[72ch]">{t('modelPreferences.legend.edited')}</dd>
          <dt><Pill size="sm" tone="outline">{t('modelPreferences.badges.custom')}</Pill></dt>
          <dd className="max-w-[72ch]">{t('modelPreferences.legend.custom')}</dd>
          <dt><strong className="font-semibold text-[color:var(--tx)]">{t('modelPreferences.effort.upTo')}</strong></dt>
          <dd className="max-w-[72ch]">{t('modelPreferences.legend.upTo')}</dd>
        </dl>
      </details>
    </section>
  )
}
