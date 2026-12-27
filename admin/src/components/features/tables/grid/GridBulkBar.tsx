import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableDetailResponse, TablePredicate } from '@nessie/schemas'
import { useToasts } from '../../../../providers/ToastProvider'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { tableRefusalMessage } from '../api'
import type { TableExportRowsTarget } from '../page/slot-props'
import { formatCount } from '../present'
import { rowWriteProblem } from '../refusals'
import { DELETE_ASKS_ABOVE, deleteRequests, filterTarget, selectionCount, type RowSelection } from './row-selection'
import { useDeletedRows } from './useDeletedRows'

type GridBulkBarProps = {
  detail: TableDetailResponse
  selection: RowSelection
  where: TablePredicate | null
  search: string
  onClear: () => void
  /** IDs confirmed gone, or the whole view for deleteWhere. */
  onDeleted: (ids: readonly string[] | null) => void
  /** The query tranche's Export, for the rows picked; absent, the button is not shown. */
  onExportRows?: (target: TableExportRowsTarget) => void
}

/**
 * The bar that rises when rows are picked: "3 rows selected" · Delete 3 rows
 * · Export selected · Clear. Deleting ticked rows says how many went, with
 * Undo; deleting every row a filter and search match says where they went.
 * Above 50 rows it asks once first. docs/plans/2026-11-17-team-databases/interface.md → "The grid"
 */
export const GridBulkBar = ({
  detail, onClear, onDeleted, onExportRows, search, selection, where,
}: GridBulkBarProps) => {
  const { t } = useTranslation('tablesGrid')
  const { t: tq } = useTranslation('tablesQuery')
  const { pushToast } = useToasts()
  const { write, announceDeleted } = useDeletedRows(detail)
  const [asking, setAsking] = useState(false)
  const [pending, setPending] = useState(false)
  const count = selectionCount(selection)
  const formatted = formatCount(count)
  const tableKey = detail.table.key

  const run = async () => {
    const requests = deleteRequests({ selection, tableKey, where, search })
    if (!requests) { pushToast({ title: t('bulk.cannotDeleteAll'), body: '' }); return }
    setPending(true)
    const deleted: string[] = []
    const gone: string[] = []
    let removed = 0
    let problem: string | null = null
    try {
      for (const request of requests) {
        const result = await write.mutateAsync(request)
        if (request.mode === 'delete') {
          problem ??= rowWriteProblem(result, request.ids.length)
          for (const outcome of result.outcomes) {
            if (!outcome.id) continue
            if (outcome.status === 'accepted') deleted.push(outcome.id)
            else if (outcome.error?.code === 'unknown_row') gone.push(outcome.id)
          }
        } else if (request.mode === 'deleteWhere') {
          removed = result.accepted
          problem = rowWriteProblem(result, request.expectedCount)
        }
      }
    } catch (error) {
      problem = tableRefusalMessage(error)
    } finally {
      setPending(false)
      setAsking(false)
    }
    if (deleted.length || gone.length || removed) {
      onDeleted(selection.kind === 'all' ? null : [...deleted, ...gone])
      onClear()
    }
    if (deleted.length) announceDeleted(deleted, problem)
    else if (removed) {
      pushToast({ title: tq('bulk.deletedByFilter', { count: removed, formatted: formatCount(removed) }),
        body: problem ?? '' })
    } else if (problem) pushToast({ title: problem, body: '' })
  }

  const exportTarget = (): TableExportRowsTarget => {
    if (selection.kind === 'ids') return { kind: 'ids', ids: [...selection.ids] }
    return { kind: 'where', ...filterTarget(where, search), count: selection.count }
  }

  if (count === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-[color:var(--sep)] bg-[color:var(--panel)]
      px-3 py-2"
      data-testid="grid-bulk-bar" role="toolbar">
      <span aria-live="polite" className="text-sm font-medium text-[color:var(--tx)]">
        {t('bulk.selected', { count, formatted })}
      </span>
      <button aria-busy={pending} className="admin-button admin-button-danger" disabled={pending}
        onClick={() => count > DELETE_ASKS_ABOVE ? setAsking(true) : void run()} type="button">
        {t('bulk.delete', { count, formatted })}
      </button>
      {onExportRows ? (
        <button className="admin-button admin-button-secondary" onClick={() => onExportRows(exportTarget())}
          type="button">
          {t('bulk.export')}
        </button>
      ) : null}
      <button className="admin-button admin-button-secondary" onClick={onClear} type="button">{t('bulk.clear')}</button>
      <ConfirmDialog
        body={t('bulk.askBody')}
        cancelLabel={t('bulk.keep')}
        confirmLabel={t('bulk.delete', { count, formatted })}
        destructive
        onCancel={() => setAsking(false)}
        onConfirm={() => void run()}
        open={asking}
        pending={pending}
        title={t('bulk.askTitle', { count, formatted })}
      />
    </div>
  )
}
