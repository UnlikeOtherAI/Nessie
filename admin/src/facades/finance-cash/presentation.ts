import type { FinanceCashArea, FinanceCashPage, FinanceCashRow } from '@nessie/schemas/finance-cash'
import type { FinanceOption, FinanceWorkspaceModel } from '../../lib/interface/catalogue.generated'
import { formatNativeSummaryAmount } from '../finance-native-summary/presentation'

export type CashText = (key: string) => string
export const cashAreas = ['accounts', 'transactions', 'receipts', 'suppliers', 'reconciliation', 'schedules', 'reports', 'preferences'] as const
const columns: Record<FinanceCashArea, (keyof FinanceCashRow)[]> = {
  accounts: ['title', 'date', 'amount'], transactions: ['title', 'date', 'account', 'amount', 'matched'],
  receipts: ['title', 'date', 'reference', 'amount', 'matched'], suppliers: ['title', 'reference'],
  reconciliation: ['title', 'reference', 'date', 'account', 'amount', 'matched'],
  schedules: ['title', 'account', 'nextDate', 'amount'], reports: ['currency', 'incoming', 'outgoing', 'amount'], preferences: [],
}
export const cashPagePath = (area: FinanceCashArea) => '/finance/live/cash/' + area
export const cashAreaLabel = (area: FinanceCashArea, t: CashText) =>
  t(area === 'reconciliation' ? 'cash.reconciliation' : 'menu.' + area)
const actionFor: Record<FinanceCashArea, string[]> = { accounts: ['account'], transactions: ['entry', 'transfer'],
  receipts: ['receipt'], suppliers: ['supplier'], reconciliation: ['import'], schedules: ['schedule'],
  reports: [], preferences: ['preferences'] }

export function cashWorkspaceModel(page: FinanceCashPage, locale: string, t: CashText): FinanceWorkspaceModel {
  const title = cashAreaLabel(page.area, t)
  const fields = columns[page.area]
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
  const format = (row: FinanceCashRow, key: keyof FinanceCashRow) => {
    const value = row[key]
    if (key === 'matched') return t('cash.' + (page.area === 'receipts' ? (row.receiptStatus ?? (value ? 'posted' : 'unposted')) : (value ? 'matched' : 'unmatched')))
    if (key === 'nextDate' && !value) return t('cash.stopped')
    if (typeof value !== 'string') return ''
    if (key === 'date' || key === 'nextDate') return dates.format(new Date(value + 'T00:00:00Z'))
    if (key === 'amount' || key === 'incoming' || key === 'outgoing') return formatNativeSummaryAmount(value, locale) + ' ' + row.currency
    return value
  }
  const actions: FinanceOption[] = actionFor[page.area]
    .filter(action => action === 'import' ? page.reconcile : page.write)
    .map(id => ({ id, label: t('cash.action.' + id) }))
  return { title, actions, table: { title, emptyLabel: t('cash.empty'),
    columns: fields.map(id => ({ id, label: t('cash.' + (id === 'amount' && page.area === 'accounts'
      ? 'balance' : id === 'amount' && page.area === 'reports' ? 'net' : id === 'matched' ? 'status' : id)), numeric: ['amount', 'incoming', 'outgoing'].includes(id) })),
    rows: page.rows.map(row => ({ id: row.id, cells: fields.map(key => format(row, key)) })) } }
}
