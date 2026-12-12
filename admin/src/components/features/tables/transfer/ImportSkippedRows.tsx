import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableColumn, TableImport } from '@nessie/schemas'
import { readTeamContentContext } from '../../../../lib/team-content-context'
import { saveDownloadBlob } from '../../../../lib/uploads'
import { useToasts } from '../../../../providers/ToastProvider'
import { formatCount } from '../present'
import { tableRefusalMessage } from '../refusals'
import { skippedRowsCsv, skippedRowsFileName } from './skipped-csv'
import { columnName, skippedReason } from './skipped-reason'

/**
 * The rows an import left out: See why lists each one (its row in the file,
 * the column, the value and why), and Download the skipped rows saves the
 * same list as a CSV built here in the browser.
 */
type ImportSkippedRowsProps = {
  /** The columns of the table the rows went into: a row names its column by key. */
  columns: readonly TableColumn[]
  imported: TableImport
}

export const ImportSkippedRows = ({ columns, imported }: ImportSkippedRowsProps) => {
  const { t } = useTranslation('tablesTransfer')
  const { pushToast } = useToasts()
  const [open, setOpen] = useState(false)
  const headings = { row: t('import.skipped.row'), column: t('import.skipped.column'),
    value: t('import.skipped.value'), reason: t('import.skipped.reason') }
  const download = () => {
    const csv = skippedRowsCsv(imported.skipped, { headings, column: (row) => columnName(row, columns),
      reason: (row) => skippedReason(row, columns) })
    const name = skippedRowsFileName(imported.source.name, t('import.skipped.fileSuffix'))
    void saveDownloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), name, readTeamContentContext())
      .catch((error: unknown) => pushToast({ body: '', title: tableRefusalMessage(error) }))
  }
  return (
    <div className="grid gap-3" data-testid="import-skipped">
      <div className="flex flex-wrap gap-2">
        <button aria-expanded={open} className="admin-button admin-button-secondary" onClick={() => setOpen(!open)}
          type="button">
          {t('import.done.seeWhy')}
        </button>
        <button className="admin-button admin-button-secondary" onClick={download} type="button">
          {t('import.done.download')}
        </button>
      </div>
      {open ? (
        <div className="max-h-80 overflow-auto rounded-[var(--surface-radius)] border border-[color:var(--sep)]">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-[color:var(--panel)] text-xs text-[color:var(--tx3)]">
              <tr>
                <th className="px-3 py-2 font-medium" scope="col">{headings.row}</th>
                <th className="px-3 py-2 font-medium" scope="col">{headings.column}</th>
                <th className="px-3 py-2 font-medium" scope="col">{headings.value}</th>
                <th className="px-3 py-2 font-medium" scope="col">{headings.reason}</th>
              </tr>
            </thead>
            <tbody>
              {imported.skipped.map((row, index) => (
                <tr className="border-t border-[color:var(--sep)] align-top" key={`${row.row}:${index}`}>
                  <td className="px-3 py-2 tabular-nums">{formatCount(row.row)}</td>
                  <td className="px-3 py-2">{columnName(row, columns)}</td>
                  <td className="max-w-48 truncate px-3 py-2" title={row.value ?? ''}>{row.value ?? ''}</td>
                  <td className="px-3 py-2 text-[color:var(--tx2)]">{skippedReason(row, columns)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {imported.rowsSkipped > imported.skipped.length ? (
            <p className="border-t border-[color:var(--sep)] px-3 py-2 text-xs text-[color:var(--tx3)]">
              {t('import.skipped.first', { count: imported.skipped.length,
                formatted: formatCount(imported.skipped.length) })}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
