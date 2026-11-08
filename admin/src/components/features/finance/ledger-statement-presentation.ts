import { financeMoney, type FinanceMovement } from './finance-records'
import type { MockNode } from './mock-types'

/** Import reviews and completed receipts read the same identified rows, without another cash projection. */
export const statementMovementTable = (id: string, rows: FinanceMovement[],
  account: { name: string; currency: string }): MockNode => ({
  id, component: 'table', presentation: { kind: 'table', rowKey: 'id', numericColumns: ['c2'], stack: true },
  props: {
    columns: [{ key: 'c0', labelKey: 'statementPresentation.entry' }, { key: 'c1', labelKey: 'statementPresentation.date' },
      { key: 'c2', label: `${account.name} · ${account.currency}` }],
    rows: rows.map(item => ({ id: item.id, c0: `${item.payee}${item.reference ? ` · ${item.reference}` : ''}`,
      c1: item.date, c2: financeMoney(item.amount, item.currency) })),
  },
})

export const statementRecordTableRow = (node: MockNode): MockNode => ({ ...node,
  presentation: { kind: 'record', numericValue: true, table: true } })

/** Match controls retain their domain field IDs and callbacks inside the ordinary responsive DataTable. */
export const statementMatchingTable = (rows: FinanceMovement[], controls: MockNode[], currency: string): MockNode => ({
  id: 'ledger-statement-matching', component: 'table',
  presentation: { kind: 'table', rowKey: 'id', numericColumns: ['c2'], stack: true, controlColumn: 'c0' },
  children: controls.map((control, index) => ({ ...control, props: { ...control.props,
    label: `${rows[index]!.payee}${rows[index]!.reference ? ` · ${rows[index]!.reference}` : ''}` } })),
  props: {
    columns: [{ key: 'c0', labelKey: 'statementPresentation.entry' }, { key: 'c1', labelKey: 'statementPresentation.date' },
      { key: 'c2', label: currency }],
    rows: rows.map((item, index) => ({ id: item.id, c0: controls[index]!.id,
    c1: item.date, c2: financeMoney(item.amount, item.currency) })),
  },
})
