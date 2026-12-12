import { GENERAL_LEDGER_PATH } from '@nessie/schemas/finance-general-ledger'
import {
  FinanceLedgerActivityQuerySchema, FinanceLedgerActivitySchema, FinanceLedgerStatementQuerySchema,
  type FinanceLedgerActivity, type FinanceLedgerActivityMode, type FinanceLedgerStatement,
  type FinanceLedgerStatementQuery,
} from '@nessie/schemas/finance-general-ledger-statements'
import type { FinanceFormModel, FinanceTableModel } from '../../../../lib/interface/catalogue.generated'
import type { CashText } from '../../../../facades/finance-cash/presentation'
import { formatNativeSummaryAmount } from '../../../../facades/finance-native-summary/presentation'

export const ledgerStatements = ['trial_balance', 'profit_and_loss', 'balance_sheet', 'earnings'] as const
export type LedgerStatementKind = typeof ledgerStatements[number]
export type LedgerPeriodDates = Pick<FinanceLedgerStatementQuery, 'from' | 'until'>
export const ledgerActivityMode: Record<LedgerStatementKind, FinanceLedgerActivityMode> = {
  trial_balance: 'closing', profit_and_loss: 'period', balance_sheet: 'closing', earnings: 'prior',
}
export const ledgerStatementLabel = (kind: LedgerStatementKind, t: CashText) => t('ledgerStatements.' + kind)
export const ledgerAccountLabel = (account: { code: string; name: string }) => account.code + ' ' + account.name
const displayAmount = (amount: string, locale: string) => formatNativeSummaryAmount(amount, locale)

const periodFields = ['from', 'until'] as const

export function ledgerPeriodFormModel(dates: LedgerPeriodDates, t: CashText): FinanceFormModel {
  return { title: t('cashReports.period'), submitLabel: t('cashReports.apply'),
    fields: periodFields.map(id => ({
      id, label: t(id === 'from' ? 'cash.from' : 'cash.to'), control: 'calendar', required: true,
      value: dates[id], options: [],
    })) }
}

export function ledgerStatementSelection(params: URLSearchParams, through: string) {
  const from = params.get('from')
  const until = params.get('until')
  const defaults = { from: through.slice(0, 8) + '01', until: through }
  const input = { from: from ?? defaults.from, until: until ?? defaults.until,
    bookId: params.get('bookId') ?? undefined, throughSequence: params.get('throughSequence') ?? undefined }
  const statement = FinanceLedgerStatementQuerySchema.safeParse(input)
  const account = FinanceLedgerActivitySchema.shape.account.shape.id.safeParse(params.get('account'))
  const activity = FinanceLedgerActivityQuerySchema.safeParse({
    ...input, mode: params.get('mode'), page: params.get('activityPage') ?? undefined,
  })
  const target = account.success && activity.success ? { id: account.data, query: activity.data } : null
  return { key: JSON.stringify([from, until]), dates: statement.success ? statement.data : defaults,
    statement: statement.data, activity: target }
}

export function clearLedgerActivity(params: URLSearchParams) {
  const next = new URLSearchParams(params)
  for (const key of ['account', 'mode', 'activityPage']) next.delete(key)
  return next
}

export function applyLedgerPeriod(params: URLSearchParams, dates: LedgerPeriodDates) {
  const { success, data } = FinanceLedgerStatementQuerySchema.safeParse({ from: dates.from, until: dates.until })
  if (!success) return null
  const next = clearLedgerActivity(params)
  next.delete('bookId')
  next.delete('throughSequence')
  for (const field of periodFields) next.set(field, data[field])
  return next
}

export function ledgerActivityJournalPath(activity: FinanceLedgerActivity, lineId: string) {
  const line = activity.entries.find(entry => entry.id === lineId)
  if (!line) return null
  const { account, from, until, throughSequence } = activity
  const params = new URLSearchParams({ accountId: account.id, from, until, throughSequence })
  return GENERAL_LEDGER_PATH + '/journals/' + line.journalId + '?' + params.toString()
}

export function ledgerStatementModel(report: FinanceLedgerStatement, kind: LedgerStatementKind,
  locale: string, t: CashText): FinanceTableModel {
  const money = (value: string) => displayAmount(value, locale)
  const total = (id: string, value: string) => {
    const label = t('ledgerStatements.' + id)
    return { id, openLabel: label, cells: [label, '', money(value)] }
  }
  const columns = ['cash.account', ...(kind === 'trial_balance'
    ? ['ledgerStatements.debit', 'ledgerStatements.credit'] : ['ledgerStatements.account_type', 'cash.amount'])]
    .map((id, index) => ({ id, label: t(id), numeric: kind === 'trial_balance' ? index > 0 : index === 2 }))
  const accounts = report.accounts
  const nominal = accounts.filter(({ kind }) => kind === 'income' || kind === 'expense')
  const position = accounts.filter(({ kind }) => kind === 'asset' || kind === 'liability' || kind === 'equity')
  const valueRow = (account: FinanceLedgerStatement['accounts'][number], amount: string) => ({
    id: account.id, openLabel: ledgerAccountLabel(account),
    cells: [ledgerAccountLabel(account), t('ledgerStatements.' + account.kind), money(amount)],
  })
  const title = ledgerStatementLabel(kind, t)
  const emptyLabel = t('cashReports.noActivity')
  if (kind === 'trial_balance') return { title, columns, emptyLabel, rows: [
    ...accounts.map(account => ({ id: account.id, openLabel: ledgerAccountLabel(account),
      cells: [ledgerAccountLabel(account), money(account.closingDebit), money(account.closingCredit)] })),
    { id: 'total',
      cells: [t('ledgerStatements.total'), money(report.trialBalance.debit), money(report.trialBalance.credit)] },
  ] }
  if (kind === 'profit_and_loss') return { title, columns, emptyLabel, rows: [
    ...nominal.map(account => valueRow(account, account.periodAmount)),
    total('income', report.profitAndLoss.income), total('expense', report.profitAndLoss.expense),
    total('net', report.profitAndLoss.net),
  ] }
  if (kind === 'earnings') return { title, columns, emptyLabel, rows: [
    ...nominal.map(account => valueRow(account, account.priorAmount)),
    total('net', report.balanceSheet.priorEarnings),
  ] }
  return { title, columns, emptyLabel, rows: [
    ...position.map(account => valueRow(account, account.closingAmount)),
    total('asset', report.balanceSheet.assets), total('liability', report.balanceSheet.liabilities),
    total('equity', report.balanceSheet.equity), total('prior_earnings', report.balanceSheet.priorEarnings),
    total('period_earnings', report.balanceSheet.periodEarnings),
    total('liabilities_and_equity', report.balanceSheet.liabilitiesAndEquity),
  ] }
}

export function ledgerActivityModel(activity: FinanceLedgerActivity, locale: string,
  t: (key: string, dates?: LedgerPeriodDates) => string) {
  const { account, mode, from, until, currency } = activity
  const amounts = { closing: account.closingAmount, period: account.periodAmount, prior: account.priorAmount }
  const table: FinanceTableModel = {
    title: ledgerAccountLabel(activity.account), emptyLabel: t('cashReports.noActivity'),
    columns: ['cash.date', 'cash.description', 'ledgerStatements.debit', 'ledgerStatements.credit']
      .map((id, index) => ({ id, label: t(id), numeric: index >= 2 })),
    rows: activity.entries.map(entry => {
      const description = entry.reversesId ? entry.memo + ' · ' + t('cash.kind.reversal') : entry.memo
      const amount = displayAmount(entry.amount, locale)
      return { id: entry.id, openLabel: description, cells: [entry.date, description,
        entry.side === 'debit' ? amount : '', entry.side === 'credit' ? amount : ''] }
    }),
  }
  return { table, period: t('ledgerStatements.activityPeriod.' + mode, { from, until }),
    amount: displayAmount(amounts[mode], locale) + ' ' + currency }
}
