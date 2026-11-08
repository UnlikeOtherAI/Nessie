import { DataTable } from '../../shared/DataTable'
import { KeyValueList } from '../../shared/KeyValueList'
import { mockText, type MockNode, type MockRuntime } from './mock-types'
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'

export const FinanceTable = ({ node, props, runtime, render }: {
  node: MockNode; props: Record<string, unknown>; runtime: MockRuntime; render: (nodes: MockNode[]) => ReactNode
}) => {
  const { t } = useTranslation('finance')
  const columns = (props.columns as { key: string; label: string; labelKey?: string; nodes?: boolean }[])
    .map(column => ({ ...column, label: column.labelKey ? t(column.labelKey) : column.label }))
  const rows = props.rows as Record<string, unknown>[]
  const presentation = node.presentation
  if (presentation?.kind === 'facts') return <KeyValueList className="finance-facts"
    items={rows.map((row, index) => ({
      label: row.labelKey ? t(mockText(row.labelKey)) : mockText(row[presentation.label]),
      value: <span className={[
        presentation.numericRows?.includes(index) ? 'finance-number' : 'finance-value',
        props.preserveWhitespace ? 'whitespace-pre-wrap' : '',
      ].join(' ')}>
        {row.valueKey ? t(mockText(row.valueKey), row.valueValues as Record<string, unknown> ?? {})
          : mockText(row[presentation.value])}</span> }))} />
  const calendar = presentation?.kind === 'calendar'
  const numeric = presentation?.kind === 'table' ? presentation.numericColumns ?? [] : []
  const table = presentation?.kind === 'table' ? presentation : undefined
  const keyColumn = table?.rowKey ?? (typeof props.rowKey === 'string' ? props.rowKey : undefined)
  const rowKey = (row: Record<string, unknown>) => keyColumn ? mockText(row[keyColumn]) : `${node.id}-${rows.indexOf(row)}`
  const action = (row: Record<string, unknown>) => table?.rowActions?.[rowKey(row)]
  return <DataTable<Record<string, unknown>> label={columns.map(column => column.label).join(' · ')} expandable={false}
    viewportClassName={calendar ? 'finance-calendar' : 'finance-table'}
    layout={calendar ? 'fixed' : 'auto'}
    minWidth={table?.stack === false && columns.length >= 6 ? '720px' : undefined}
    stackBelowSm={!calendar && presentation?.kind === 'table' && presentation.stack !== false}
    columns={columns.map(column => ({ key: column.key, header: column.label,
      align: numeric.includes(column.key) ? 'right' : 'left',
      render: row => table?.controlColumn === column.key
        ? render(node.children?.filter(child => child.id === row[column.key]) ?? [])
        : column.nodes ? <div className="flex min-w-0 flex-wrap gap-2">{render(row[column.key] as MockNode[])}</div>
        : <span className={numeric.includes(column.key) ? 'finance-number' : 'finance-value'}>
          {mockText(row[column.key])}</span> }))}
    rows={rows} rowKey={rowKey} canOpenRow={row => Boolean(action(row))}
    onRowClick={table?.rowActions ? row => {
      const selected = action(row)
      if (selected) runtime.act(selected.actions, selected.id)
    } : undefined} rowActionLabel={row => mockText(row[columns[0]!.key])} />
}
