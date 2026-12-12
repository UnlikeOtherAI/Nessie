import type { FinanceCashArea, FinanceCashPage, FinanceCashRow } from '@nessie/schemas/finance-cash'
import type { FinanceFactGroup, FinanceOption, FinanceWorkspaceModel } from '../../lib/interface/catalogue.generated'
import { formatNativeSummaryAmount } from '../finance-native-summary/presentation'
import { bankListPath } from './bank-model'

export type CashText = (key: string) => string
export const cashAreas = ['accounts', 'transactions', 'receipts', 'suppliers', 'reconciliation', 'schedules', 'templates', 'reports'] as const
const columns: Record<FinanceCashArea, (keyof FinanceCashRow)[]> = {
  accounts: ['title', 'date', 'amount', 'archived'],
  transactions: ['title', 'date', 'account', 'transferAccount', 'amount', 'kind', 'matched'],
  receipts: ['title', 'date', 'reference', 'amount', 'matched'], suppliers: ['title', 'reference'],
  reconciliation: ['title', 'reference', 'date', 'account', 'amount', 'matched'],
  templates: ['title', 'account', 'transferAccount', 'amount'],
  schedules: ['title', 'account', 'nextDate', 'amount'], reports: ['currency', 'incoming', 'outgoing', 'amount'], preferences: [],
}
export const cashPagePath = (area: FinanceCashArea) => '/finance/live/cash/' + area
export const cashRecordPath = (area: FinanceCashArea, id: string) => cashPagePath(area) + '/' + encodeURIComponent(id)
export const cashEditorPath = (owner: string, action: string, search = '') => owner + '/edit/' + encodeURIComponent(action) + search
const cashDateLabel = (value: string, locale: string) => new Intl.DateTimeFormat(locale,
  { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z'))
const cashMoneyLabel = (value: string, locale: string, code: string) => formatNativeSummaryAmount(value, locale) + ' ' + code
const cashStatus = (row: FinanceCashRow) => row.archived ? 'archived' : 'active'
export const cashAreaLabel = (area: FinanceCashArea, t: CashText) =>
  t(area === 'reconciliation' ? 'cash.reconciliation' : 'menu.' + area)
const actionFor: Record<FinanceCashArea, string[]> = { accounts: ['account'], transactions: ['entry', 'transfer'],
  receipts: ['receipt'], suppliers: ['supplier'], reconciliation: ['import'], schedules: ['schedule'],
  templates: ['createTemplate'], reports: [], preferences: ['preferences'] }

export function cashWorkspaceModel(page: FinanceCashPage, locale: string, t: CashText): FinanceWorkspaceModel {
  const title = page.selectedAccount ? t('cash.ledger') : cashAreaLabel(page.area, t)
  const fields = columns[page.area].filter(id => !page.selectedAccount || id !== 'account')
  const format = (row: FinanceCashRow, key: keyof FinanceCashRow) => {
    const value = row[key]
    if (key === 'matched') return t('cash.' + (page.area === 'receipts' ? (row.receiptStatus ?? (value ? 'posted' : 'unposted')) : (value ? 'matched' : 'unmatched')))
    if (key === 'nextDate' && !value) return t('cash.stopped')
    if (key === 'archived') return t('cash.' + cashStatus(row))
    if (key === 'kind') return value ? t('cash.kind.' + value) : ''
    if (typeof value !== 'string') return ''
    if (key === 'date' || key === 'nextDate') return cashDateLabel(value, locale)
    if (key === 'amount' || key === 'incoming' || key === 'outgoing') return cashMoneyLabel(value, locale, row.currency!)
    return value
  }
  const actions: FinanceOption[] = (page.selectedAccount?.archived ? [] : actionFor[page.area])
    .filter(action => action === 'import' ? page.reconcile : page.write)
    .map(id => ({ id, label: t('cash.action.' + id) }))
  return { title, actions, table: { title, emptyLabel: t('cash.empty'),
    columns: fields.map(id => ({ id, label: t('cash.' + (id === 'amount' && page.area === 'accounts'
      ? 'balance' : id === 'amount' && page.area === 'reports' ? 'net' : id === 'matched' || id === 'archived' ? 'status' : id === 'kind' ? 'kindLabel' : id)), numeric: ['amount', 'incoming', 'outgoing'].includes(id) })),
    rows: page.rows.map(row => ({ id: row.id, openLabel: row.title, cells: fields.map(key => format(row, key)) })) } }
}

/** A saved record as a picker names it, with the same dates and amounts its own page shows. */
export const cashRecordOptionLabel = (row: FinanceCashRow, locale: string) => [row.title,
  row.date ? cashDateLabel(row.date, locale) : undefined,
  row.amount && row.currency ? cashMoneyLabel(row.amount, locale, row.currency) : undefined,
].filter(Boolean).join(' · ')

export function cashAccountModel(row: FinanceCashRow, write: boolean, locale: string, t: CashText, through?: string) {
  const facts: FinanceFactGroup = { id: 'account', title: t('cash.account'), facts: [
    { label: t('cash.status'), value: t('cash.' + cashStatus(row)) },
    { label: t('cash.opening'), value: cashMoneyLabel(row.opening!, locale, row.currency!) },
    { label: t(through ? 'cash.balanceThrough' : 'cash.balance'), value: cashMoneyLabel(row.amount!, locale, row.currency!) },
  ] }
  const management = (['renameAccount', row.archived ? 'reactivateAccount' : 'archiveAccount'] as const)
    .map(id => ({ id, label: t('cash.action.' + id) }))
  const links: FinanceOption[] = [
    { id: bankListPath('unmatched', row.id), label: cashAreaLabel('reconciliation', t) },
    { id: cashPagePath('schedules') + '?account=' + row.id, label: cashAreaLabel('schedules', t) },
  ]
  return { title: row.title, facts, management: write ? management : [], links }
}

export function cashMovementModel(row: FinanceCashRow, write: boolean, locale: string, t: CashText) {
  const facts: FinanceFactGroup = { id: 'movement', title: t('cash.movement'), facts: [
    { label: t('cash.date'), value: cashDateLabel(row.date!, locale) },
    { label: t('cash.amount'), value: cashMoneyLabel(row.amount!, locale, row.currency!) },
    { label: t('cash.kindLabel'), value: t('cash.kind.' + (row.kind ?? 'entry')) },
    { label: t('cash.status'), value: t(row.matched ? 'cash.matched' : 'cash.unmatched') },
    ...(row.reference ? [{ label: t('cash.supplier'), value: row.reference }] : []),
    ...(row.transferAccount ? [{ label: t('cash.transferAccount'), value: row.transferAccount }] : []),
  ] }
  const links: FinanceOption[] = []
  if (row.accountId) links.push({ id: cashRecordPath('accounts', row.accountId), label: row.account ?? t('cash.account') })
  if (row.transferEntryId) links.push({ id: cashRecordPath('transactions', row.transferEntryId), label: t('cash.openTransferLeg') })
  if (row.transferFeeId) links.push({ id: cashRecordPath('transactions', row.transferFeeId), label: t('cash.openTransferFee') })
  // A fee posts in the sending account, so its transfer is not "in the other account".
  if (row.transferFeeForId) links.push({ id: cashRecordPath('transactions', row.transferFeeForId), label: t('cash.openFeeTransfer') })
  if (row.reversesId) links.push({ id: cashRecordPath('transactions', row.reversesId), label: t('cash.openOriginal') })
  if (row.reversedById) links.push({ id: cashRecordPath('transactions', row.reversedById), label: t('cash.openReversal') })
  if (row.payableBill) links.push({ id: cashRecordPath('suppliers', row.payableBill.supplierId) + '?bill=' + row.payableBill.id,
    label: t('payables.openBill') })
  if (row.receiptId) links.push({ id: cashRecordPath('receipts', row.receiptId), label: t('cash.openReceipt') })
  if (row.scheduleId) links.push({ id: cashRecordPath('schedules', row.scheduleId), label: t('cash.openSchedule') })
  if (row.statementLineId) links.push({ id: cashRecordPath('reconciliation', row.statementLineId) + '?tab=matched',
    label: t('cash.openStatementLine') })
  return { title: row.title, facts, links, actions: write && row.canReverse
    ? [{ id: 'reverseEntry', label: t(row.transferEntryId || row.transferFeeForId ? 'cash.action.reverseTransfer' : 'cash.action.reverseEntry') }] : [] }
}
