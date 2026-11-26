import {
  FINANCE_STATEMENT_MAX_BYTES, FinanceCashStatementInputSchema, type FinanceCashPage,
  type FinanceCashRow, type FinanceCashStatementInput, type FinanceCashStatementReview,
} from '@nessie/schemas/finance-cash'
import type { FinanceFactGroup, FinanceFormField, FinanceFormModel, FinanceTableModel, FinanceWorkspaceModel } from '../../lib/interface/catalogue.generated'
import { formatNativeSummaryAmount } from '../finance-native-summary/presentation'

export type BankText = (key: string, values?: Record<string, unknown>) => string
export const bankTabs = ['unmatched', 'matched', 'statements'] as const
export type BankTab = typeof bankTabs[number]
export const bankPath = '/finance/live/cash/reconciliation'
export const bankRecordPath = (id: string, tab: BankTab) => bankPath + '/' + id + '?tab=' + tab

export const bankAccountField = (value: string, t: BankText): FinanceFormField => ({
  id: 'account', label: t('cash.account'), control: 'record', source: 'accounts', value, options: [], required: true,
})
export const bankAmount = (amount: string, currency: string, locale: string) =>
  formatNativeSummaryAmount(amount, locale) + ' ' + currency
export const bankDate = (value: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z'))
export const bankInstant = (value: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))

function table(title: string, emptyLabel: string, columns: Array<[id: string, label: string, numeric?: boolean]>,
  rows: FinanceTableModel['rows']): FinanceTableModel {
  return { title, emptyLabel, rows,
    columns: columns.map(([id, label, numeric]) => ({ id, label, numeric: numeric ?? false })) }
}

export function bankWorkspaceModel(
  page: FinanceCashPage, tab: BankTab, locale: string, t: BankText,
): FinanceWorkspaceModel {
  const title = t('cash.reconciliation')
  const isStatement = tab === 'statements'
  return { title, actions: page.reconcile ? [{ id: 'import', label: t('cash.action.import') }] : [],
    table: table(t('bank.' + tab), t('bank.empty.' + tab),
      [['title', t(isStatement ? 'bank.statement' : 'cash.description')], ['account', t('cash.account')],
        ['date', t(isStatement ? 'bank.endDate' : 'cash.date')],
        ['amount', t(isStatement ? 'bank.closingAmount' : 'cash.amount'), true],
        ...(isStatement ? [['status', t('cash.status')] as [string, string]] : [])],
      page.rows.map(row => ({ id: row.id, cells: [isStatement ? row.statement?.filename ?? t('bank.pasted') : row.title,
        row.account ?? '', row.date ? bankDate(row.date, locale) : '',
        row.amount && row.currency ? bankAmount(row.amount, row.currency, locale) : '',
        ...(isStatement ? [t(row.statement?.closed ? 'bank.closed' : 'bank.open')] : [])],
        openLabel: isStatement ? t('bank.openStatement', { date: row.date ? bankDate(row.date, locale) : '' }) : row.title,
      }))),
  }
}

export function bankCandidatesModel(rows: FinanceCashRow[], locale: string, t: BankText): FinanceTableModel {
  return table(t('bank.candidates'), t('bank.empty.candidates'),
    [['title', t('cash.description')], ['date', t('cash.date')], ['amount', t('cash.amount'), true]],
    rows.map(row => ({ id: row.id, openLabel: t('bank.selectMatch', { name: row.title }),
      cells: [row.title, row.date ? bankDate(row.date, locale) : '',
        row.amount && row.currency ? bankAmount(row.amount, row.currency, locale) : ''] })))
}

export function bankReviewModel(
  rows: FinanceCashStatementReview['rows'], currency: string, locale: string, t: BankText,
): FinanceTableModel {
  return table(t('bank.review'), t('bank.empty.review'),
    [['row', t('bank.row')], ['date', t('cash.date')], ['reference', t('cash.reference')], ['title', t('cash.description')],
      ['amount', t('cash.amount'), true], ['status', t('cash.status')]],
    rows.map(row => ({ id: String(row.row), cells: [String(row.row), bankDate(row.date, locale), row.externalId,
      row.description, bankAmount(row.amount, currency, locale), t(row.duplicate ? 'bank.duplicate' : 'bank.new')] })))
}

export async function bankStatementInput(values: { accountId: string; endDate: string; closingAmount: string },
  source: { file: File } | { text: string }): Promise<FinanceCashStatementInput> {
  if ('file' in source && (source.file.size > FINANCE_STATEMENT_MAX_BYTES || !/\.csv$/i.test(source.file.name)))
    throw new Error('fileType')
  const bytes = 'file' in source ? new Uint8Array(await source.file.arrayBuffer()) : new TextEncoder().encode(source.text)
  if (bytes.length === 0 || bytes.length > FINANCE_STATEMENT_MAX_BYTES) throw new Error('fileType')
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
  return FinanceCashStatementInputSchema.parse({ ...values, filename: 'file' in source ? source.file.name : null,
    original: btoa(chunks.join('')) })
}

export type BankDecision = 'close' | 'reopen' | 'correct'

export function bankStatementModel(row: FinanceCashRow, locale: string, t: BankText) {
  const statement = row.statement!
  const money = (value: string) => bankAmount(value, row.currency!, locale)
  const showDate = (value: string) => bankDate(value, locale)
  const facts: FinanceFactGroup = { id: 'position', title: t('bank.position'),
    facts: [
      ['cash.account', row.account ?? ''],
      ['bank.endDate', showDate(statement.endDate)],
      ['bank.closingAmount', money(statement.closingAmount)],
      ['bank.recordedBalance', money(statement.recordedBalance)],
      ['bank.difference', money(statement.difference)],
      ['bank.unmatched', String(statement.unmatched)],
      ['bank.unmatchedEntries', String(statement.unmatchedEntries)],
    ].map(([label, value]) => ({ label: t(label!), value: value! })),
  }
  const events = statement.history ?? []
  const eventLabels = { closed: t('bank.closed'), reopened: t('bank.reopened'), corrected: t('bank.corrected') }
  const history = table(t('bank.history'), t('bank.empty.history'),
    [['status', t('cash.status')], ['when', t('cash.date')], ['closing', t('bank.closingAmount'), true],
      ['recorded', t('bank.recordedBalance'), true], ['reason', t('bank.reason')]],
    events.map(event => ({ id: String(event.sequence), cells: [eventLabels[event.action], bankInstant(event.at, locale),
      event.previousEndDate && event.previousClosingAmount
        ? [showDate(event.previousEndDate) + ' · ' + money(event.previousClosingAmount),
          showDate(event.endDate) + ' · ' + money(event.closingAmount)].join(' → ')
        : money(event.closingAmount),
      money(event.recordedBalance), event.reason ?? '',
    ] })))
  const decisions: BankDecision[] = statement.closed ? statement.canReopen ? ['reopen'] : []
    : statement.canClose ? ['close', 'correct'] : ['correct']
  return { facts, history, decisions }
}

export function bankDecisionModel(
  decision: BankDecision, values: Record<string, string>, t: BankText,
): FinanceFormModel {
  const field = (id: string, control: FinanceFormField['control']): FinanceFormField =>
    ({ id, control, value: values[id] ?? '', label: t('bank.' + id), options: [], required: true })
  const fields = decision === 'close' ? [] : [field('reason', 'text')]
  if (decision === 'correct') fields.unshift(field('endDate', 'calendar'), field('closingAmount', 'decimal'))
  const title = t('bank.action.' + decision)
  return { title, submitLabel: title, fields }
}
