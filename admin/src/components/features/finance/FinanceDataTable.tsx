import type { FinanceTableModel, FinanceTableRow } from '../../../lib/interface/catalogue.generated'
import { DataTable } from '../../shared/DataTable'

/** Cells follow the catalogue column order. The current page owns navigation and read admission. */
export const FinanceDataTable = ({ model, onOpen, openLabel }: {
  model: FinanceTableModel; onOpen?: (id: string) => void; openLabel?: string
}) => <DataTable<FinanceTableRow> label={model.title} rows={model.rows} rowKey={row => row.id}
  empty={model.emptyLabel} expandable={!onOpen} stackBelowSm layout={onOpen ? 'fixed' : 'auto'}
  onRowClick={onOpen ? row => onOpen(row.id) : undefined} rowActionLabel={row => row.openLabel ?? openLabel ?? model.title}
  columns={model.columns.map((column, index) => ({
    key: column.id, header: column.label, align: column.numeric ? 'right' : 'left',
    render: row => <bdi className={column.numeric ? 'tabular-nums' : 'whitespace-pre-line break-words'}>{row.cells[index]}</bdi>,
  }))} />
