import type { FinanceCashBankMatchHistory, FinanceCashPage, FinanceCashRow, FinanceCashStatementProposalReview,
  FinanceCashStatementReview } from '@nessie/schemas/finance-cash'
import { FINANCE_CURRENCY_PRECISION, type FinanceCurrency } from '@nessie/schemas/finance-money'
import type { FinanceFactGroup, FinanceFormField, FinanceFormModel, FinanceTableModel, FinanceWorkspaceModel } from '../../lib/interface/catalogue.generated'
import { formatNativeSummaryAmount } from '../finance-native-summary/presentation'

export type BankText = (key: string, values?: Record<string, unknown>) => string
export const bankTabs = ['unmatched', 'matched', 'statements'] as const
export type BankTab = typeof bankTabs[number]
export const bankPath = '/finance/live/cash/reconciliation'
function bankSearch(tab: BankTab, accountId?: string, statementId?: string) {
  const params = new URLSearchParams({ tab })
  if (accountId) params.set('account', accountId)
  if (statementId) params.set('statement', statementId)
  return '?' + params.toString()
}
export const bankListPath = (tab: BankTab, accountId?: string, statementId?: string) =>
  bankPath + bankSearch(tab, accountId, statementId)
export const bankRecordPath = (id: string, tab: BankTab, accountId?: string) =>
  bankPath + '/' + encodeURIComponent(id) + bankSearch(tab, accountId)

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

const bankMinorUnits = (currency: FinanceCurrency, amount: string) => {
  const [whole = '0', fraction = ''] = amount.replace('-', '').split('.')
  const units = BigInt(whole + fraction.padEnd(FINANCE_CURRENCY_PRECISION[currency], '0'))
  return amount.startsWith('-') ? -units : units
}

/** The exact decimal sum of saved cash amounts, in the currency's own precision. */
export function bankSum(currency: FinanceCurrency, amounts: readonly string[]): string {
  const precision = FINANCE_CURRENCY_PRECISION[currency]
  const total = amounts.reduce((sum, amount) => sum + bankMinorUnits(currency, amount), 0n)
  const digits = (total < 0n ? -total : total).toString().padStart(precision + 1, '0')
  const point = digits.length - precision
  return (total < 0n ? '-' : '') + digits.slice(0, point) + (precision ? '.' + digits.slice(point) : '')
}

type BankMatchEntry = FinanceCashBankMatchHistory['rows'][number]['entries'][number]

/** Comparisons use the same date and amount order for both saved selections. */
export function orderBankMatchEntries(entries: readonly BankMatchEntry[]): BankMatchEntry[] {
  return entries.map(entry => ({
    entry, magnitude: bankMinorUnits(entry.currency, entry.amount.replace('-', '')),
  })).sort((a, b) => a.entry.date.localeCompare(b.entry.date) || a.entry.currency.localeCompare(b.entry.currency)
    || (a.magnitude === b.magnitude ? 0 : a.magnitude > b.magnitude ? -1 : 1)
    || a.entry.description.localeCompare(b.entry.description) || a.entry.id.localeCompare(b.entry.id))
    .map(({ entry }) => entry)
}

export const bankCandidateTitle = (row: FinanceCashRow) =>
  row.reference ? row.title + ' · ' + row.reference : row.title

export function bankCandidatesModel(rows: FinanceCashRow[], locale: string, t: BankText): FinanceTableModel {
  return table(t('bank.candidates'), t('bank.empty.candidates'),
    [['title', t('cash.description')], ['date', t('cash.date')], ['amount', t('cash.amount'), true]],
    rows.map(row => ({ id: row.id, openLabel: t('bank.selectMatch', { name: bankCandidateTitle(row) }),
      cells: [bankCandidateTitle(row), row.date ? bankDate(row.date, locale) : '',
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

const proposedDecision = { statementClose: 'close', statementReopen: 'reopen', statementCorrect: 'correct' } as const

/** The exact bank change a connected program proposed, in the words of the person's own controls. */
export function bankProposalModel(review: FinanceCashStatementProposalReview, locale: string, t: BankText) {
  const money = (value: string) => bankAmount(value, review.currency, locale)
  const day = (value: string) => bankDate(value, locale)
  const facts = (pairs: Array<[label: string, value: string]>) =>
    pairs.map(([label, value]) => ({ label: t(label), value }))
  if (review.action === 'statementImport') return { title: t('bank.saveImport'),
    help: review.rows.length ? undefined : t('bank.emptyStatement'),
    facts: facts([['cash.account', review.accountName], ['bank.file', review.filename ?? t('bank.pasted')],
      ['bank.endDate', day(review.endDate)], ['bank.closingAmount', money(review.closingAmount)]]) }
  const decision = proposedDecision[review.action]
  const change = (from: string, to: string) => from === to ? from : from + ' → ' + to
  const corrected = review.action === 'statementCorrect' ? review : undefined
  return { title: t('bank.action.' + decision), help: t('bank.actionHelp.' + decision, { date: day(review.endDate) }),
    facts: facts([['cash.account', review.accountName],
      ['bank.endDate', change(day(review.endDate), day(corrected?.nextEndDate ?? review.endDate))],
      ['bank.closingAmount', change(money(review.closingAmount),
        money(corrected?.nextClosingAmount ?? review.closingAmount))],
      ['bank.recordedBalance', money(review.recordedBalance)], ['bank.difference', money(review.difference)],
      ...(review.action === 'statementClose' ? [] : [['bank.reason', review.reason] as [string, string]])]) }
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
