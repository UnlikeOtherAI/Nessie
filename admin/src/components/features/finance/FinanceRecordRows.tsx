import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTable } from '../../shared/DataTable'
import { Row, RowList } from '../../shared/RowList'
import { Icon } from '../../primitives/icons'
import { boundProps, visibleNode, type MockNode, type MockRuntime } from './mock-types'
import { financeNodeText, isFinanceRecord } from './finance-collections'

type RecordParts = { node: MockNode; title: MockNode[]; detail: MockNode[]; value: MockNode[]; selection: MockNode[] }
const parts = (node: MockNode): RecordParts => {
  const children = node.children ?? []
  const label = children.find(child => child.component === 'stack')
  return { node, title: label?.children?.slice(0, 1) ?? children.filter(child => child.component === 'text').slice(0, 1),
    detail: label?.children?.slice(1) ?? [], selection: children.filter(child => child.component === 'checkbox'),
    value: children.filter(child => child !== label && !['icon', 'checkbox'].includes(child.component)
      && (label || child !== children.find(item => item.component === 'text'))) }
}

export const FinanceRecordRows = ({ nodes, runtime, render }: {
  nodes: MockNode[]; runtime: MockRuntime; render: (nodes: MockNode[]) => ReactNode
}) => {
  const { t } = useTranslation('finance')
  const rows: RecordParts[] = []
  const collect = (children: MockNode[]) => {
    for (const child of children) {
      if (!visibleNode(child, runtime.state)) continue
      if (isFinanceRecord(child)) rows.push(parts(child))
      else collect(child.children ?? [])
    }
  }
  collect(nodes)
  const table = ['receipts', 'receipt_filtered', 'receipts_page_2', 'review_queue', 'ready_queue',
    'transactions', 'transactions_page_2', 'transactions_filtered', 'transactions_no_matches', 'invoices', 'invoices_page_2',
    'suppliers', 'suppliers_page_2', 'schedules', 'schedules_page_2'].includes(runtime.screenId ?? '')
  const open = (row: RecordParts) => runtime.act(row.node.interaction ?? [], row.node.id)
  if (table) return <DataTable<RecordParts> expandable={false} label={t('list.records')} stackBelowSm
    rows={rows} rowKey={row => row.node.id} onRowClick={open}
    rowActionLabel={row => financeNodeText(row.node, runtime.state)}
    columns={[
      { key: 'record', header: t('list.record'), render: row => row.selection.length
        ? <div className="flex items-center gap-2">
          <div className="w-11 shrink-0 [&_label]:text-[0px] [&_label]:leading-none"
            onClick={event => event.stopPropagation()}>{render(row.selection)}</div>
          <div className="min-w-0">{render(row.title)}</div>
        </div> : render(row.title) },
      { key: 'details', header: t('list.details'), render: row => render(row.detail) },
      { key: 'value', header: t('list.amountStatus'), align: 'right', render: row => render(row.value) },
    ]} />
  return <RowList label={t('list.records')}>{rows.map(row => <Row key={row.node.id} wrapTitle
    data={{ 'data-finance-node': row.node.id }} onClick={() => open(row)}
    title={render(row.title)} subtitle={row.detail.length ? <span className="whitespace-normal">
      {render(row.detail)}</span> : undefined}
    trailing={<><span className="text-right text-sm tabular-nums">{render(row.value)}</span>
      <Icon name="chevronRight" /></>}>
    {row.node.props?.title ? <span>{String(boundProps(row.node, runtime.state).title)}</span> : null}
  </Row>)}</RowList>
}
