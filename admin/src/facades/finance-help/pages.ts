import { matchRoutePath } from '../../lib/route-match'
import { FinanceCashAreaSchema, type FinanceCashArea } from '@nessie/schemas/finance-cash'
import { FinanceLedgerActivityModeSchema } from '@nessie/schemas/finance-general-ledger-statements'

/** Every live Finance screen a person can stand on, including its tab and detail variants. */
export const FINANCE_HELP_PAGES = [
  'home', 'accounts', 'accountLedger', 'transactions', 'transaction', 'receipts', 'receipt',
  'suppliers', 'supplier', 'unpaidBills', 'supplierBill', 'reconciliation', 'statementImport', 'statementLine', 'statement',
  'schedules', 'schedule', 'templates', 'template', 'reports', 'preferences', 'clients', 'client',
  'drafts', 'draft', 'issuer', 'invoices', 'invoice', 'invoicePreparations', 'invoicePreparation',
  'credits', 'credit', 'creditPreparations', 'creditPreparation', 'settlements', 'settlement',
  'ledger', 'ledgerProposal', 'ledgerAccount', 'ledgerHistory', 'ledgerSources', 'ledgerClose', 'ledgerNewJournal',
  'ledgerJournal', 'employee', 'ownPayslip', 'employeeReceipt', 'payroll', 'payRunStart', 'payRun',
  'payRunCorrection', 'payEntry', 'payAmountsImport', 'payPeople', 'payPerson', 'payPeopleImport',
  'staffPayslip', 'payTime', 'monthEnd', 'compliance',
  'bankConnections', 'ledgerStatements', 'ledgerStatementActivity', 'unknown',
] as const
export type FinanceHelpPageId = typeof FINANCE_HELP_PAGES[number]

const payrollRoutes: readonly [string, FinanceHelpPageId][] = [
  ['/finance/live/me', 'employee'],
  ['/finance/live/me/receipts/new', 'employeeReceipt'],
  ['/finance/live/payroll', 'payroll'],
  ['/finance/live/payroll/runs/new', 'payRunStart'],
  ['/finance/live/payroll/people', 'payPeople'],
  ['/finance/live/payroll/people/new', 'payPerson'],
  ['/finance/live/payroll/people/import', 'payPeopleImport'],
  ['/finance/live/payroll/time', 'payTime'],
  ['/finance/live/month-end', 'monthEnd'],
  ['/finance/live/compliance', 'compliance'],
  ['/finance/live/me/payslips/:ownPayslipId', 'ownPayslip'],
  ['/finance/live/me/receipts/:submissionId', 'employeeReceipt'],
  ['/finance/live/payroll/runs/:runId', 'payRun'],
  ['/finance/live/payroll/runs/:runId/correct', 'payRunCorrection'],
  ['/finance/live/payroll/runs/:runId/import', 'payAmountsImport'],
  ['/finance/live/payroll/people/:workerId', 'payPerson'],
  ['/finance/live/payroll/payslips/:payslipId', 'staffPayslip'],
  ['/finance/live/payroll/runs/:runId/people/:workerId', 'payEntry'],
]

type CashPages = { list: FinanceHelpPageId; record?: FinanceHelpPageId }
const cashPages: Record<FinanceCashArea, CashPages> = {
  accounts: { list: 'accounts', record: 'accountLedger' },
  transactions: { list: 'transactions', record: 'transaction' },
  receipts: { list: 'receipts', record: 'receipt' },
  suppliers: { list: 'suppliers', record: 'supplier' },
  reconciliation: { list: 'reconciliation', record: 'statementLine' },
  schedules: { list: 'schedules', record: 'schedule' },
  templates: { list: 'templates', record: 'template' },
  reports: { list: 'reports' },
  preferences: { list: 'preferences' },
}

const cashPage = (segments: string[], query: URLSearchParams): FinanceHelpPageId => {
  const area = FinanceCashAreaSchema.safeParse(segments[0])
  if (!area.success || segments.length > 2) return 'unknown'
  const [, record] = segments
  const pages = cashPages[area.data]
  if (area.data === 'reports' && !record && query.get('view') === 'accounting') {
    return query.get('account') && FinanceLedgerActivityModeSchema.safeParse(query.get('mode')).success
      ? 'ledgerStatementActivity' : 'ledgerStatements'
  }
  if (!record) return pages.list
  if (area.data === 'reconciliation') {
    if (record === 'import') return 'statementImport'
    return query.get('tab') === 'statements' ? 'statement' : 'statementLine'
  }
  if (area.data === 'suppliers' && record === 'bills') return 'unpaidBills'
  if (area.data === 'suppliers' && query.has('bill')) return 'supplierBill'
  return pages.record ?? pages.list
}

const documentPage = (kind: 'invoice' | 'credit', segments: string[]): FinanceHelpPageId => {
  const [first, second] = segments
  if (!first) return kind === 'invoice' ? 'invoices' : 'credits'
  if (first !== 'preparations') return segments.length > 1 ? 'unknown' : kind
  if (segments.length > 2) return 'unknown'
  if (second) return kind === 'invoice' ? 'invoicePreparation' : 'creditPreparation'
  return kind === 'invoice' ? 'invoicePreparations' : 'creditPreparations'
}

const ledgerPage = ([area, record, ...rest]: string[]): FinanceHelpPageId => {
  if (rest.length) return 'unknown'
  if (record) {
    if (area === 'accounts' && record === 'new') return 'ledgerAccount'
    if (area === 'journals') return record === 'new' ? 'ledgerNewJournal' : 'ledgerJournal'
    return 'unknown'
  }
  if (!area || area === 'accounts') return 'ledger'
  if (area === 'history') return 'ledgerHistory'
  if (area === 'sources') return 'ledgerSources'
  if (area === 'close') return 'ledgerClose'
  return 'unknown'
}

/**
 * The page a live Finance address shows. Only the page's kind comes out: record
 * ids, names and query values never become part of the help a program can read.
 */
export const financeHelpPage = (pathname: string, search = ''): FinanceHelpPageId => {
  if (pathname === '/admin/finance') {
    switch (new URLSearchParams(search).get('section')) {
      case 'issuer': return 'issuer'
      case 'labels':
      case 'reporting': return 'preferences'
      case 'ledger': return 'ledgerAccount'
      default: return 'bankConnections'
    }
  }
  const [root, live, section, ...rest] = pathname.split('/').filter(Boolean)
  if (root !== 'finance' || (live !== undefined && live !== 'live')) return 'unknown'
  if (!section) return 'home'
  if (section === 'payroll' || section === 'me' || section === 'month-end' || section === 'compliance') {
    return payrollRoutes.find(([pattern]) => matchRoutePath(pattern, pathname))?.[1] ?? 'unknown'
  }
  const query = new URLSearchParams(search)
  if (section === 'cash') return cashPage(rest.at(-2) === 'edit' ? rest.slice(0, -2) : rest, query)
  if (section === 'general-ledger') return !rest.length && query.get('proposal') ? 'ledgerProposal' : ledgerPage(rest)
  if (section === 'invoices' && !rest.length) {
    if (query.get('tab') === 'drafts') return 'drafts'
    if (query.get('tab') === 'prepared') return 'invoicePreparations'
  }
  if (section === 'invoices') return documentPage('invoice', rest)
  if (section === 'credits') return documentPage('credit', rest)
  if (section === 'clients') return rest.length === 0 ? 'clients' : rest.length === 5 ? 'client' : 'unknown'
  if (section === 'issuer') return rest.length === 0 ? 'issuer' : 'unknown'
  if (rest.length > 1) return 'unknown'
  if (section === 'drafts') return rest.length ? 'draft' : 'drafts'
  if (section === 'settlements') return rest.length ? 'settlement' : 'settlements'
  return 'unknown'
}
