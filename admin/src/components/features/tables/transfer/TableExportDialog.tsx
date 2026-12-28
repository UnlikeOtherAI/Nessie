import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableDetailResponse } from '@nessie/schemas'
import { claimError } from '../../../../lib/claimed-errors'
import { ChoiceGroup } from '../../../shared/ChoiceGroup'
import { Dialog } from '../../../shared/Dialog'
import { tableRefusalMessage, useExportTable } from '../api'
import type { TableExportRowsTarget } from '../page/slot-props'
import { formatCount } from '../present'
import type { TableQueryState } from '../useTableQueryState'
import { exportChoices, exportRequest, targetCount, type ExportFormat, type ExportWhat } from './export-request'

type TableExportDialogProps = {
  detail: TableDetailResponse
  state: TableQueryState
  /** The rows Export selected or Export these rows named; null for More › Export. */
  target: TableExportRowsTarget | null
  onClose: () => void
}

/**
 * Export the visible view, a selection, a question's answer or the whole
 * table. For an unchanged table only the format needs choosing.
 * docs/plans/2026-11-17-team-databases/interface.md → "7. Export"
 */
export const TableExportDialog = ({ detail, onClose, state, target }: TableExportDialogProps) => {
  const { t } = useTranslation('tablesTransfer')
  const { t: common } = useTranslation('common')
  const run = useExportTable(detail.table.id)
  // Capture what was typed, even during the grid's debounce. Refreshing or
  // removing a saved view under this dialog must not widen the export.
  const [{ offersViewExport, showing }] = useState(() => ({
    offersViewExport: state.offersViewExport,
    showing: state.requestedQuery,
  }))
  const shown = JSON.stringify(showing) === JSON.stringify(state.query) ? state.result : null
  const [what, setWhat] = useState<ExportWhat>(target ? 'chosen' : offersViewExport ? 'showing' : 'whole')
  const [format, setFormat] = useState<ExportFormat>('xlsx')
  const chosen = target ? targetCount(target) : null

  const showingLabel = (): string => {
    if (!shown) return t('export.showing')
    const formatted = formatCount(shown.total)
    return shown.mode === 'aggregate' ? t('export.summary', { count: shown.total, formatted })
      : t('export.showingCount', { count: shown.total, formatted })
  }
  const chosenLabel = (): string => {
    const key = target?.kind === 'query' ? 'export.these' : 'export.ticked'
    return chosen === null ? t(key) : t(`${key}Count`, { count: chosen, formatted: formatCount(chosen) })
  }
  const labels: Record<ExportWhat, () => string> = { chosen: chosenLabel, showing: showingLabel,
    whole: () => t('export.whole') }
  const choices = exportChoices({ target: target !== null, offersViewExport })
  const options = choices.map((value) => ({ label: labels[value](), value }))
  const rows = detail.table.rowCount
  const request = useMemo(() => exportRequest({
    format, showing, target, tableKey: detail.table.key, what,
  }), [detail.table.key, format, showing, target, what])
  const submit = () => {
    if (request) run.mutate({ name: detail.table.name, request }, { onError: claimError, onSuccess: onClose })
  }

  return (
    <Dialog dismissDisabled={run.isPending} onClose={onClose} open title={t('export.title')}>
      <div className="grid gap-4" data-testid="table-export">
        {choices.length > 1 ? (
          <ChoiceGroup label={t('export.what')} onChange={setWhat} options={options} value={what} variant="card" />
        ) : (
          <p className="text-sm text-[color:var(--tx)]" data-testid="export-whole">
            {t('export.wholeCount', { count: rows, formatted: formatCount(rows) })}
          </p>
        )}
        <ChoiceGroup label={t('export.as')} onChange={setFormat} options={[
          { label: t('export.excel'), value: 'xlsx' as const }, { label: t('export.csv'), value: 'csv' as const },
        ]} value={format} />
        {!request || run.isError ? (
          <p className="text-xs text-[color:var(--danger-text)]" role="alert">
            {!request ? t('export.selectionTooLarge') : tableRefusalMessage(run.error)}
          </p>
        ) : null}
        <div className="flex justify-end gap-2 pt-1">
          <button className="admin-button admin-button-secondary" disabled={run.isPending} onClick={onClose}
            type="button">
            {common('cancel')}
          </button>
          <button aria-busy={run.isPending} className="admin-button admin-button-primary"
            disabled={!request || run.isPending} onClick={submit} type="button">
            {run.isPending ? t('export.preparing') : t('export.export')}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
