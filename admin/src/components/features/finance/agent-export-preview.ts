import { agentTable, agentText } from './agent-presentation-nodes'
import { financeMoney, type FinanceMovement } from './finance-records'
import type { AccountantHandoff } from './accountant-handoff'
import type { ExportReceipt } from './receipt-export'
import type { MockNode } from './mock-types'

const paragraph = (id: string, text: string): MockNode => ({ id, component: 'paragraph', props: { text } })
const receiptTitle = (row: ExportReceipt) => [row.values.supplier, row.values.reference].filter(Boolean).join(' · ')
const movementTitle = (row: FinanceMovement) => [row.payee, row.reference, row.date].filter(Boolean).join(' · ')

/** Keep document identity together so every monetary column fits beside it on desktop. */
export const receiptFilePreview = (rows: ExportReceipt[], referenceOnly: boolean): MockNode =>
  referenceOnly ? agentTable('table_2399', ['supplier', 'reference'],
    rows.map(row => [row.values.supplier, row.values.reference]))
    : agentTable('table_2399', ['receipt', 'net', 'tax', 'total', 'currency'], rows.map(row => [
      [paragraph(`receipt-file-${row.id}-title`, receiptTitle(row)),
        paragraph(`receipt-file-${row.id}-document`, `${row.values.type} · ${row.values.date}`)],
      ...[row.values.net, row.values.tax, row.values.total].map(value => value
        ? `${row.documentSign === -1 && Number(value) !== 0 ? '-' : ''}${value}` : '—'),
      row.values.currency.slice(0, 3),
    ]), ['net', 'tax', 'total'], ['receipt'])

/** Describe frozen exported records using the references a person sees in Finance. */
export const accountantFilePreview = (snapshot: AccountantHandoff): MockNode[] => {
  const account = (id: string) => {
    const row = snapshot.accounts.find(item => item.id === id)
    if (!row) return id
    const matches = snapshot.accounts.filter(item => item.name === row.name && item.currency === row.currency)
    return `${row.name} · ${row.currency}${matches.length > 1
      ? ` · #${matches.findIndex(item => item.id === id) + 1}` : ''}`
  }
  const document = (id: string) => snapshot.invoices.find(row => row.id === id)?.reference
    ?? snapshot.supplierObligations.find(row => row.id === id)?.reference ?? id
  const movement = (id: string) => {
    const row = snapshot.movements.find(item => item.id === id)
    return row ? movementTitle(row) : id
  }
  const supplier = (id: string) => snapshot.suppliers.find(row => row.id === id)?.name ?? id
  const rows: [string, string][] = [
    ...snapshot.receipts.map(row => ['receipt', `${receiptTitle(row)} · ${row.values.date}`] as [string, string]),
    ...snapshot.movements.map(row => ['movement',
      `${movementTitle(row)} · ${financeMoney(row.amount, row.currency)}`] as [string, string]),
    ...snapshot.invoices.map(row => ['invoice', `${row.reference} · ${row.issued}`] as [string, string]),
    ...snapshot.credits.map(row => ['credit',
      `${row.reference} · ${row.date} · ${financeMoney(row.totalMinor / 100, row.currency)}`] as [string, string]),
    ...snapshot.allocations.map(row => ['allocation',
      `${document(row.recordId)} · ${movement(row.movementId)}`] as [string, string]),
    ...snapshot.corrections.map(row => ['correction',
      `${movementTitle(row.original)} · ${row.date}`] as [string, string]),
    ...snapshot.statements.map(row => ['statement',
      `${account(row.accountId)} · ${row.date} · ${financeMoney(row.closing,
        snapshot.accounts.find(item => item.id === row.accountId)?.currency ?? 'GBP')}`] as [string, string]),
    ...snapshot.accounts.map(row => ['account', account(row.id)] as [string, string]),
    ...snapshot.transfers.map(row => ['transfer',
      `${account(row.fromId)} → ${account(row.toId)} · ${row.date}`] as [string, string]),
    ...snapshot.suppliers.map(row => ['supplier', row.name] as [string, string]),
    ...snapshot.supplierObligations.map(row => ['supplierDocument',
      [row.reference, supplier(row.supplierId), row.originalReference,
        financeMoney(row.totalMinor / 100, row.currency)].filter(Boolean).join(' · ')] as [string, string]),
  ]
  const kindKeys: Record<string, string> = { receipt: 'agentTasks.receipt', movement: 'agentTasks.cashEntry',
    invoice: 'agentTasks.invoice', credit: 'agentTasks.creditNote', allocation: 'agentTasks.paymentLink',
    correction: 'agentTasks.cashCorrection', statement: 'agentTasks.statement', account: 'configuration.incomeAccount',
    transfer: 'agentTasks.transfer', supplier: 'agentTasks.supplier', supplierDocument: 'agentTasks.supplierDocument' }
  return [agentTable('table_2399', ['recordType', 'records'], rows.map(([kind, title], index) => [
    [{ id: `handoff-kind-${index}`, component: 'paragraph', props: { textKey: kindKeys[kind] } }], title,
  ]), [], ['recordType']), ...snapshot.exclusions.map((row, index) => agentText(`handoff-omission-${index}`,
    row.reason === 'document-date-unavailable-included' ? 'undatedIncluded' : 'recordNotIncluded',
    { reference: document(row.id), reason: row.reason }))]
}
