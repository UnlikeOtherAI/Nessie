import { DataTable } from '../../shared/DataTable'
import { KeyValueList } from '../../shared/KeyValueList'
import { mockText, type MockNode } from './mock-types'

export const FinanceTable = ({ node, props }: { node: MockNode; props: Record<string, unknown> }) => {
  const columns = props.columns as { key: string; label: string }[]
  const rows = props.rows as Record<string, unknown>[]
  const presentation = node.presentation
  if (presentation?.kind === 'facts') return <KeyValueList className="finance-facts"
    items={rows.map((row, index) => ({ label: mockText(row[presentation.label]),
      value: <span className={presentation.numericRows?.includes(index) ? 'finance-number' : 'finance-value'}>
        {mockText(row[presentation.value])}</span> }))} />
  const calendar = presentation?.kind === 'calendar'
  const numeric = presentation?.kind === 'table' ? presentation.numericColumns ?? [] : []
  return <DataTable<Record<string, unknown>> label={columns.map(column => column.label).join(' · ')} expandable={false}
    viewportClassName={calendar ? 'finance-calendar' : 'finance-table'}
    layout={calendar ? 'fixed' : 'auto'} minWidth={!calendar && columns.length >= 6 ? '720px' : undefined}
    stackBelowSm={!calendar && presentation?.kind === 'table' && presentation.stack !== false}
    columns={columns.map(column => ({ key: column.key, header: column.label,
      align: numeric.includes(column.key) ? 'right' : 'left',
      render: row => <span className={numeric.includes(column.key) ? 'finance-number' : 'finance-value'}>
        {mockText(row[column.key])}</span> }))}
    rows={rows} rowKey={row => `${node.id}-${rows.indexOf(row)}`} />
}
