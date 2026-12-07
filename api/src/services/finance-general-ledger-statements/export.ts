import type {
  FinanceLedgerActivityMode, FinanceLedgerStatement,
} from '@nessie/schemas/finance-general-ledger-statements'
import { cashCsvText } from '../finance-cash-reports/csv-text.js'

export const ledgerStatementPath = '/finance/live/cash/reports'

export function financeLedgerStatementFile(report: FinanceLedgerStatement, format: 'csv' | 'json') {
  return {
    filename: 'accounting-statements-' + report.from + '--' + report.until + '-seq-' + report.throughSequence + '.' + format,
    mime: format === 'csv' ? 'text/csv' : 'application/json',
    content: format === 'csv' ? financeLedgerStatementCsv(report) : JSON.stringify(report, null, 2),
  }
}

const cell = (value: string) => '"' + value.replace(/"/g, '""') + '"'

function reportLink(report: FinanceLedgerStatement, statement: string,
  account?: { id: string; mode: FinanceLedgerActivityMode }) {
  const query = new URLSearchParams({ view: 'accounting', statement, from: report.from, until: report.until,
    bookId: report.bookId, throughSequence: report.throughSequence })
  if (account) {
    query.set('account', account.id)
    query.set('mode', account.mode)
  }
  return ledgerStatementPath + '?' + query.toString()
}

export function financeLedgerStatementCsv(report: FinanceLedgerStatement) {
  const header = ['statement', 'record', 'account_id', 'account_code', 'account_name', 'account_type',
    'currency', 'debit', 'credit', 'amount', 'value', 'source']
  type Row = { statement: string; record: string; accountId?: string; code?: string;
    name?: string; accountType?: string;
    debit?: string; credit?: string; amount?: string; value?: string; source?: string }
  type Account = FinanceLedgerStatement['accounts'][number]
  const accountRow = (statement: string, account: Account, mode: FinanceLedgerActivityMode,
    values: Pick<Row, 'debit' | 'credit' | 'amount'>): Row => ({
    statement, record: 'account', accountId: account.id, code: cashCsvText(account.code),
    name: cashCsvText(account.name), accountType: account.kind,
    source: reportLink(report, statement, { id: account.id, mode }), ...values,
  })
  const total = (statement: string, record: string, amount: string): Row => ({ statement, record, amount })
  const trial = 'trial_balance'
  const profit = 'profit_and_loss'
  const sheet = 'balance_sheet'
  const earnings = 'earnings'
  const isNominal = ({ kind }: Account) => kind === 'income' || kind === 'expense'
  const nominal = report.accounts.filter(isNominal)
  const metadata = { version: String(report.version), coverage: report.coverage,
    organization_id: report.organizationId, team_id: report.teamId, book_id: report.bookId,
    from_inclusive: report.from, until_inclusive: report.until, through_sequence: report.throughSequence }
  const rows: Row[] = [
    ...Object.entries(metadata).map(([record, value]) => ({ statement: 'snapshot', record, value })),
    ...report.accounts.map(account => accountRow(trial, account, 'closing',
      { debit: account.closingDebit, credit: account.closingCredit })),
    { statement: trial, record: 'total', ...report.trialBalance },
    ...nominal.map(account => accountRow(profit, account, 'period', { amount: account.periodAmount })),
    total(profit, 'income', report.profitAndLoss.income),
    total(profit, 'expenses', report.profitAndLoss.expense),
    total(profit, 'net', report.profitAndLoss.net),
    ...report.accounts.filter(account => !isNominal(account)).map(account =>
      accountRow(sheet, account, 'closing', { amount: account.closingAmount })),
    total(sheet, 'assets', report.balanceSheet.assets),
    total(sheet, 'liabilities', report.balanceSheet.liabilities),
    total(sheet, 'posted_equity', report.balanceSheet.equity),
    { ...total(sheet, 'prior_earnings', report.balanceSheet.priorEarnings), source: reportLink(report, earnings) },
    { ...total(sheet, 'period_earnings', report.balanceSheet.periodEarnings), source: reportLink(report, profit) },
    total(sheet, 'liabilities_and_equity', report.balanceSheet.liabilitiesAndEquity),
    ...nominal.map(account => accountRow(earnings, account, 'prior', { amount: account.priorAmount })),
  ]
  const records = rows.map(row => [
    row.statement, row.record, row.accountId, row.code, row.name, row.accountType,
    report.currency, row.debit, row.credit, row.amount, row.value, row.source,
  ].map(value => cell(value ?? '')).join(','))
  return ['\ufeff' + header.join(','), ...records].join('\r\n') + '\r\n'
}
