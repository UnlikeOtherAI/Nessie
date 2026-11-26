import type { ReactNode } from 'react'
import type { FinanceTableModel, FinanceTableRow } from '../../../lib/interface/catalogue.generated'
import { DataTable } from '../../shared/DataTable'

export const FinanceDataTable = ({ model, onOpen, openLabel, loading, expandable, renderCell }: {
  model: FinanceTableModel; onOpen?: (id: string) => void; openLabel?: string; loading?: boolean; expandable?: boolean
  renderCell?: (row: FinanceTableRow, column: string) => ReactNode
}) => <DataTable<FinanceTableRow> label={model.title} rows={model.rows} rowKey={row => row.id}
  empty={model.emptyLabel} loading={loading} expandable={expandable ?? !onOpen} stackBelowSm layout={onOpen ? 'fixed' : 'auto'}
  onRowClick={onOpen ? row => onOpen(row.id) : undefined}
  rowActionLabel={row => row.openLabel ?? openLabel ?? model.title}
  columns={model.columns.map((column, index) => ({
    key: column.id, header: column.label, align: column.numeric ? 'right' : 'left',
    render: row => renderCell?.(row, column.id) ??
      <bdi className={column.numeric ? 'tabular-nums' : 'whitespace-pre-line break-words'}>{row.cells[index]}</bdi>,
  }))} />
