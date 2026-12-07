import type { ReactNode } from 'react'
import type { FinanceTableModel, FinanceTableRow } from '../../../lib/interface/catalogue.generated'
import { DataTable } from '../../shared/DataTable'
import './finance-controls.css'

/** Cells follow the catalogue column order. The current page owns navigation and read admission. */
export const FinanceDataTable = ({ model, onOpen, canOpen, openLabel, loading, expandable, layout, renderCell }: {
  model: FinanceTableModel; onOpen?: (id: string) => void; openLabel?: string; loading?: boolean; expandable?: boolean
  canOpen?: (id: string, row: FinanceTableRow) => boolean
  layout?: 'auto' | 'fixed'
  renderCell?: (row: FinanceTableRow, column: string) => ReactNode
}) => <DataTable<FinanceTableRow> label={model.title} rows={model.rows} rowKey={row => row.id}
  viewportClassName="finance-table"
  empty={model.emptyLabel} loading={loading} expandable={expandable ?? !onOpen} stackBelowSm layout={layout ?? (onOpen ? 'fixed' : 'auto')}
  canOpenRow={canOpen ? row => canOpen(row.id, row) : undefined}
  onRowClick={onOpen ? row => onOpen(row.id) : undefined}
  rowActionLabel={row => row.openLabel ?? openLabel ?? model.title}
  columns={model.columns.map((column, index) => ({
    key: column.id, header: column.label, align: column.numeric ? 'right' : 'left',
    render: row => renderCell?.(row, column.id) ??
      <bdi className={column.numeric ? 'tabular-nums' : 'whitespace-pre-line break-words'}>{row.cells[index]}</bdi>,
  }))} />
