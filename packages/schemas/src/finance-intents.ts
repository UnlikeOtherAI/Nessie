import type { FinanceCashCommand } from './finance-cash.js'
import type { FinanceCashLabelCommand } from './finance-cash-classification.js'
import { GENERAL_LEDGER_PATH, type GeneralLedgerCommand } from './finance-general-ledger.js'
import type { FinanceNativeAction } from './finance-native-ledger.js'
import type { FinancePayableCommand } from './finance-payables.js'
import type { FinanceReportingCommand } from './finance-reporting.js'

/**
 * Who completes each Finance change, for every client that is not the person at
 * the Finance screen: connected programs today, native shells later.
 *
 * `program` is preparation a person can see and undo: evidence, drafts, reference
 * data, categories, plans and matches. `person` changes recorded money or
 * balances, signs off a period, issues or corrects a legal document, moves a
 * settlement or reaches a customer. Those finish with the person's own review in
 * Finance. Each record type below is exhaustive, so a new command cannot ship
 * without choosing a side.
 */
export type FinanceIntentBoundary = 'program' | 'person'

export const FINANCE_CASH_COMMAND_BOUNDARIES = {
  account: 'person',
  renameAccount: 'program',
  archiveAccount: 'program',
  reactivateAccount: 'program',
  reverseEntry: 'person',
  entry: 'person',
  transfer: 'person',
  createTemplate: 'program',
  editTemplate: 'program',
  archiveTemplate: 'program',
  supplier: 'program',
  receipt: 'program',
  editReceipt: 'program',
  postReceipt: 'person',
  voidReceipt: 'person',
  setReceiptLines: 'program',
  categoriseReceipt: 'program',
  matchReceipt: 'program',
  detachReceipt: 'program',
  import: 'person',
  statementImport: 'person',
  statementClose: 'person',
  statementReopen: 'person',
  statementCorrect: 'person',
  match: 'program',
  matchGroup: 'person',
  schedule: 'program',
  editSchedule: 'program',
  postScheduled: 'person',
  stopSchedule: 'program',
  skipSchedule: 'program',
  pauseSchedule: 'program',
  resumeSchedule: 'program',
  preferences: 'program',
} as const satisfies Record<FinanceCashCommand['action'], FinanceIntentBoundary>

/** Every supplier bill change moves what the team owes. */
export const FINANCE_PAYABLE_COMMAND_BOUNDARIES = {
  bill: 'person', credit: 'person', reverseCredit: 'person', voidBill: 'person',
  payment: 'person', reversal: 'person',
} as const satisfies Record<FinancePayableCommand['action'], FinanceIntentBoundary>

export const FINANCE_GENERAL_LEDGER_COMMAND_BOUNDARIES = {
  setup: 'person', account: 'person', post: 'person', reverse: 'person', close: 'person',
} as const satisfies Record<GeneralLedgerCommand['action'], 'person'>

export const FINANCE_LABEL_COMMAND_BOUNDARIES = {
  create: 'program', rename: 'program', archive: 'program', restore: 'program',
} as const satisfies Record<FinanceCashLabelCommand['action'], FinanceIntentBoundary>

export const FINANCE_REPORTING_COMMAND_BOUNDARIES = {
  settings: 'program', rate: 'program',
} as const satisfies Record<FinanceReportingCommand['action'], FinanceIntentBoundary>

/** Native documents and their money are legal records: a program reads them, a person writes them. */
export const FINANCE_NATIVE_ACTION_BOUNDARIES = {
  'issuer.configure': 'person',
  'series.create': 'person',
  'invoice.prepare': 'person',
  'invoice.issue': 'person',
  'invoice.availability.record': 'person',
  'invoice.responsibility.record': 'person',
  'invoice.retention.extend': 'person',
  'credit.prepare': 'person',
  'credit.issue': 'person',
  'credit.availability.record': 'person',
  'credit.responsibility.record': 'person',
  'credit.retention.extend': 'person',
  'settlement.record': 'person',
  'allocation.create': 'person',
  'allocation.reverse': 'person',
  'refund.record': 'person',
  'association.remap': 'person',
  'dispute.record': 'person',
  'dispute.resolve': 'person',
} as const satisfies Record<FinanceNativeAction, 'person'>

type ActionsWith<M extends Record<string, FinanceIntentBoundary>, B extends FinanceIntentBoundary> =
  { [K in keyof M]: M[K] extends B ? K : never }[keyof M]
export type FinanceProgramCashAction = ActionsWith<typeof FINANCE_CASH_COMMAND_BOUNDARIES, 'program'>
export type FinancePersonCashAction = ActionsWith<typeof FINANCE_CASH_COMMAND_BOUNDARIES, 'person'>

const actionsWith = <A extends string>(map: Record<string, FinanceIntentBoundary>, boundary: FinanceIntentBoundary) =>
  Object.entries(map).flatMap(([action, side]) => side === boundary ? [action as A] : [])
export const FINANCE_PROGRAM_CASH_ACTIONS =
  actionsWith<FinanceProgramCashAction>(FINANCE_CASH_COMMAND_BOUNDARIES, 'program')
export const FINANCE_PERSON_CASH_ACTIONS =
  actionsWith<FinancePersonCashAction>(FINANCE_CASH_COMMAND_BOUNDARIES, 'person')

export const isFinanceProgramCashAction = (action: string): action is FinanceProgramCashAction =>
  Object.hasOwn(FINANCE_CASH_COMMAND_BOUNDARIES, action)
  && FINANCE_CASH_COMMAND_BOUNDARIES[action as FinanceCashCommand['action']] === 'program'

export const FINANCE_PAGE_IDS = [
  'home', 'clients', 'drafts', 'draft', 'accounts', 'account', 'transactions', 'transaction', 'receipts',
  'receipt', 'suppliers', 'supplier', 'reconciliation', 'bankLine', 'statement', 'schedules', 'schedule', 'templates',
  'template', 'preferences', 'reports', 'issuer', 'invoices', 'invoice', 'invoicePreparations',
  'invoicePreparation', 'credits', 'credit', 'creditPreparations', 'creditPreparation', 'settlements',
  'settlement', 'books', 'generalLedger',
] as const
export type FinancePageId = typeof FINANCE_PAGE_IDS[number]

/** The Finance addresses a client may open. `:id` is the record the page is about. */
export const FINANCE_PAGE_PATHS: Record<FinancePageId, string> = {
  home: '/finance',
  clients: '/finance/live/clients',
  drafts: '/finance/live/drafts',
  draft: '/finance/live/drafts/:id',
  accounts: '/finance/live/cash/accounts',
  account: '/finance/live/cash/accounts/:id',
  transactions: '/finance/live/cash/transactions',
  transaction: '/finance/live/cash/transactions/:id',
  receipts: '/finance/live/cash/receipts',
  receipt: '/finance/live/cash/receipts/:id',
  suppliers: '/finance/live/cash/suppliers',
  supplier: '/finance/live/cash/suppliers/:id',
  reconciliation: '/finance/live/cash/reconciliation',
  bankLine: '/finance/live/cash/reconciliation/:id',
  // The same address opens a bank line, so a statement names its tab.
  statement: '/finance/live/cash/reconciliation/:id?tab=statements',
  schedules: '/finance/live/cash/schedules',
  schedule: '/finance/live/cash/schedules/:id',
  templates: '/finance/live/cash/templates',
  template: '/finance/live/cash/templates/:id',
  preferences: '/finance/live/cash/preferences',
  reports: '/finance/live/cash/reports',
  issuer: '/finance/live/issuer',
  invoices: '/finance/live/invoices',
  invoice: '/finance/live/invoices/:id',
  invoicePreparations: '/finance/live/invoices/preparations',
  invoicePreparation: '/finance/live/invoices/preparations/:id',
  credits: '/finance/live/credits',
  credit: '/finance/live/credits/:id',
  creditPreparations: '/finance/live/credits/preparations',
  creditPreparation: '/finance/live/credits/preparations/:id',
  settlements: '/finance/live/settlements',
  settlement: '/finance/live/settlements/:id',
  books: '/admin/apps/xero?tab=about',
  generalLedger: GENERAL_LEDGER_PATH,
}

/** A record page without its record is the record's own list. */
const FINANCE_PAGE_LISTS: Partial<Record<FinancePageId, FinancePageId>> = {
  draft: 'drafts', account: 'accounts', transaction: 'transactions', receipt: 'receipts', supplier: 'suppliers',
  bankLine: 'reconciliation', statement: 'reconciliation', schedule: 'schedules', template: 'templates', invoice: 'invoices',
  invoicePreparation: 'invoicePreparations', credit: 'credits', creditPreparation: 'creditPreparations',
  settlement: 'settlements',
}

export const financePagePath = (page: FinancePageId, recordId?: string): string => {
  const list = FINANCE_PAGE_LISTS[page]
  if (!list) return FINANCE_PAGE_PATHS[page]
  return recordId ? FINANCE_PAGE_PATHS[page].replace(':id', encodeURIComponent(recordId)) : FINANCE_PAGE_PATHS[list]
}

/** Where the person completes each cash change that is theirs. */
export const FINANCE_PERSON_CASH_PAGES: Record<FinancePersonCashAction, FinancePageId> = {
  account: 'accounts', reverseEntry: 'transaction', entry: 'transactions', transfer: 'transactions',
  postReceipt: 'receipt', voidReceipt: 'receipt', import: 'reconciliation', statementImport: 'reconciliation',
  statementClose: 'statement', statementReopen: 'statement', statementCorrect: 'statement',
  matchGroup: 'bankLine',
  postScheduled: 'schedule',
}

/** Where the person completes each native change. */
export const FINANCE_NATIVE_ACTION_PAGES: Record<FinanceNativeAction, FinancePageId> = {
  'issuer.configure': 'issuer', 'series.create': 'issuer',
  'invoice.prepare': 'draft', 'invoice.issue': 'invoicePreparation',
  'invoice.availability.record': 'invoicePreparation', 'invoice.responsibility.record': 'invoicePreparation',
  'invoice.retention.extend': 'invoice',
  'credit.prepare': 'invoice', 'credit.issue': 'creditPreparation',
  'credit.availability.record': 'creditPreparation', 'credit.responsibility.record': 'creditPreparation',
  'credit.retention.extend': 'credit',
  'settlement.record': 'settlements', 'allocation.create': 'settlement', 'allocation.reverse': 'settlement',
  'refund.record': 'settlement', 'association.remap': 'invoice',
  'dispute.record': 'invoice', 'dispute.resolve': 'invoice',
}
