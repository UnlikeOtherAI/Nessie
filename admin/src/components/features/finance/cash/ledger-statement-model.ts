import type { FinanceLedgerActivity, FinanceLedgerStatement } from '@nessie/schemas/finance-general-ledger-statements'
import type { FinanceTableModel } from '../../../../lib/interface/catalogue.generated'
import type { CashText } from '../../../../facades/finance-cash/presentation'
import { formatNativeSummaryAmount } from '../../../../facades/finance-native-summary/presentation'

export const ledgerStatements = ['trial_balance', 'profit_and_loss', 'balance_sheet', 'earnings'] as const
export type LedgerStatementKind = typeof ledgerStatements[number]
export const ledgerStatementLabel = (kind: LedgerStatementKind, t: CashText) => t('ledgerStatements.' + kind)
export const ledgerAccountLabel = (account: { code: string; name: string }) => account.code + ' ' + account.name
const displayAmount = (amount: string, locale: string) => formatNativeSummaryAmount(amount, locale)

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

export function ledgerActivityModel(activity: FinanceLedgerActivity, locale: string, t: CashText): FinanceTableModel {
  return {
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
}
