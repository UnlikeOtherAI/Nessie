import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTable } from '../../shared/DataTable'
import { Row, RowList } from '../../shared/RowList'
import { Icon } from '../../primitives/icons'
import { IdentityTile } from '../../primitives/IdentityTile'
import { boundProps, visibleNode, type MockNode, type MockRuntime } from './mock-types'
import { financeNodeText, financeRecordParts, isFinanceRecord } from './finance-collections'

type RecordParts = ReturnType<typeof financeRecordParts>

export const FinanceRecordRows = ({ nodes, runtime, render }: {
  nodes: MockNode[]; runtime: MockRuntime; render: (nodes: MockNode[]) => ReactNode
}) => {
  const { t } = useTranslation('finance')
  const rows: RecordParts[] = []
  const collect = (children: MockNode[]) => {
    for (const child of children) {
      if (!visibleNode(child, runtime.state)) continue
      if (isFinanceRecord(child)) rows.push(financeRecordParts(child, runtime.state))
      else collect(child.children ?? [])
    }
  }
  collect(nodes)
  const table = rows.some(row => row.node.presentation?.kind === 'record' && row.node.presentation.table)
    || ['receipts', 'receipt_filtered', 'receipts_page_2', 'review_queue', 'ready_queue',
    'transactions', 'transactions_page_2', 'transactions_filtered', 'transactions_no_matches',
    'invoices', 'invoices_page_2', 'invoices_no_matches', 'suppliers', 'suppliers_page_2', 'suppliers_no_matches',
    'schedules', 'schedules_page_2', 'schedules_no_matches'].includes(runtime.screenId ?? '')
  const open = (row: RecordParts) => runtime.act(row.node.interaction ?? [], row.node.id)
  const value = (row: RecordParts) => <span className={row.node.presentation?.kind === 'record'
    && row.node.presentation.numericValue ? 'finance-number' : 'finance-value'}>{render(row.value)}</span>
  if (table) return <DataTable<RecordParts> expandable={false} label={t('list.records')} stackBelowSm
    viewportClassName="finance-records" layout="fixed"
    rows={rows} rowKey={row => row.node.id} onRowClick={open}
    rowActionLabel={row => [...row.title, ...row.detail, ...row.value]
      .map(node => financeNodeText(node, runtime.state)).join(' ')}
    columns={[
      { key: 'record', header: t('list.record'), render: row => row.selection.length
        ? <div className="flex items-center gap-2">
          <div className="w-11 shrink-0 [&_label]:text-[0px] [&_label]:leading-none"
            onClick={event => event.stopPropagation()}>{render(row.selection)}</div>
          <div className="min-w-0">{render(row.title)}</div>
        </div> : render(row.title) },
      { key: 'details', header: t('list.details'), render: row => render(row.detail) },
      { key: 'value', header: t('list.amountStatus'), align: 'right', render: value },
    ]} />
  return <RowList className="finance-records w-full min-w-0" label={t('list.records')}>{rows.map(row => <Row key={row.node.id} wrapTitle
    data={{ 'data-finance-node': row.node.id }} onClick={() => open(row)}
    leading={row.node.presentation?.kind === 'record' && row.node.presentation.identity
      ? <IdentityTile size={24} imageUrl={null} label={row.node.presentation.identity.label}
        fallback={{ kind: 'initials', text: row.node.presentation.identity.initials }} /> : undefined}
    title={render(row.title)} subtitle={row.detail.length ? <span className="whitespace-normal">
      {render(row.detail)}</span> : undefined}
    trailing={<><span className="text-right text-sm tabular-nums">{value(row)}</span>
      <Icon name="chevronRight" /></>}>
    {row.node.props?.title ? <span>{String(boundProps(row.node, runtime.state).title)}</span> : null}
  </Row>)}</RowList>
}
