import {
  GeneralLedgerAccountKindSchema, GeneralLedgerJournalKindSchema, GeneralLedgerSourceKindSchema,
  type GeneralLedgerSourceKind,
  type GeneralLedgerHistorySchema, type GeneralLedgerProposal, type GeneralLedgerSourcePageSchema,
  type GeneralLedgerWorkspaceSchema,
  type GeneralLedgerCounterpartsSchema, type GeneralLedgerCloseReviewSchema, type GeneralLedgerJournalSchema,
} from '@nessie/schemas/finance-general-ledger'
import type { z } from 'zod'
import { FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import type { FinanceFactGroup, FinanceFormModel, FinanceTableModel } from '../lib/interface/catalogue.generated'
import { financeAction, financeField, type FinanceField, type FinanceText } from './finance-presentation'

type Review = GeneralLedgerProposal['review']
type JournalLine = Review['lines'][number]
type SourceRef = NonNullable<Extract<Review['command'], { action: 'post' }>['source']>['primary']

export function ledgerChartTable(
  accounts: z.infer<typeof GeneralLedgerWorkspaceSchema>['accounts'], t: FinanceText,
): FinanceTableModel {
  return {
    title: t('ledger.accounts'), emptyLabel: t('ledger.noAccounts'),
    columns: [
      { id: 'code', label: t('ledger.code'), numeric: false },
      { id: 'name', label: t('ledger.name'), numeric: false },
      { id: 'kind', label: t('ledger.accountKind'), numeric: false },
    ],
    rows: accounts.map(account => ({
      id: account.id, openLabel: t('ledger.accountHistory'),
      cells: [account.code, account.name, t('ledger.' + account.kind)],
    })),
  }
}

export function ledgerHistoryTable(
  rows: z.infer<typeof GeneralLedgerHistorySchema>['rows'], locale: string, t: FinanceText,
): FinanceTableModel {
  return {
    title: t('ledger.history'), emptyLabel: t('ledger.noHistory'),
    columns: [
      { id: 'entry', label: t('ledger.entry'), numeric: false },
      { id: 'date', label: t('ledger.effectiveDate'), numeric: false },
      { id: 'recorded', label: t('ledger.recorded'), numeric: false },
      { id: 'actor', label: t('ledger.actor'), numeric: false },
    ],
    rows: rows.map(row => {
      const entry = [t('ledger.' + (row.journalKind ?? row.action)), row.memo ?? row.account?.name].filter(Boolean).join(' · ')
      const coverage = row.closeCoverage
      const description = coverage ? entry + '\n' + t('ledger.closeCoverage', {
        count: coverage.pending, from: coverage.from, until: coverage.until,
      }) : entry
      return {
        id: row.id, openLabel: row.action === 'post' || row.action === 'reverse' ? t('ledger.viewJournal') : undefined,
        cells: [description, row.date ?? '', new Date(row.recordedAt).toLocaleString(locale), row.actorId],
      }
    }),
  }
}

export function ledgerLines(
  lines: readonly JournalLine[], currency: string | undefined, t: FinanceText,
): FinanceTableModel {
  return {
    title: t('ledger.viewJournal'),
    emptyLabel: t('ledger.noHistory'),
    columns: [
      { id: 'account', label: t('ledger.account'), numeric: false },
      { id: 'side', label: t('ledger.side'), numeric: false },
      { id: 'amount', label: currency ? t('ledger.amount', { currency }) : t('cash.amount'), numeric: true },
    ],
    rows: lines.map((line, position) => ({
      id: String(position),
      cells: [line.account.code + ' ' + line.account.name, t('ledger.' + line.side), line.amount],
    })),
  }
}

export function ledgerSourceFacts(refs: readonly SourceRef[], t: FinanceText): FinanceFactGroup {
  return {
    id: 'sources', title: t('ledger.source'),
    facts: refs.map(ref => ({ label: t('ledger.' + ref.kind), value: ref.id })),
  }
}

const proposalLabels = {
  setup: 'createBooks', account: 'addAccount', post: 'post', reverse: 'reverseJournal', close: 'closePeriod',
} as const

const proposalStatuses = {
  pending: 'statusPending', completed: 'statusApproved', declined: 'statusRejected',
  cancelled: 'statusCancelled', expired: 'statusExpired',
} as const

export function ledgerProposalPresentation(row: Pick<GeneralLedgerProposal, 'review' | 'status'>, access: {
  canDecide: boolean; canWrite: boolean; canClose: boolean
}, t: FinanceText, approval: FinanceText, decision: FinanceText) {
  const { command, book, lines, closeCoverage } = row.review
  const source = command.action === 'post' ? command.source : undefined
  const facts: FinanceFactGroup = { id: 'proposal', title: t('ledger.' + proposalLabels[command.action]), facts: [] }
  const add = (key: string, value: string) => facts.facts.push({ label: t(key), value })
  if (command.action === 'setup') {
    add('cash.currency', command.currency)
    add('ledger.opensOn', command.opensOn)
  }
  if (command.action === 'account') {
    add('ledger.account', command.code + ' · ' + command.name)
    add('ledger.accountKind', t('ledger.' + command.kind))
  }
  if ('date' in command) {
    add('ledger.effectiveDate', command.date)
    add('ledger.memo', command.memo)
  }
  if (command.action === 'post') add('ledger.journalKind', t('ledger.' + command.kind))
  if (book) add('ledger.sequence', book.throughSequence)
  if (source?.distinctReason) add('ledger.reason', source.distinctReason)
  if (source?.priorPeriod) {
    add('ledger.sourceDate', source.priorPeriod.sourceDate)
    add('ledger.priorPeriodReason', source.priorPeriod.reason)
  }
  return {
    facts,
    status: approval('child.approvalGate.' + proposalStatuses[row.status]),
    listLabel: facts.title + ('memo' in command ? ' · ' + command.memo : ''),
    lines: ledgerLines(lines, book?.currency, t),
    sources: ledgerSourceFacts(source ? [source.primary, ...(source.aliases ?? [])] : [], t),
    coverage: closeCoverage && t('ledger.closeCoverage', {
      count: closeCoverage.pending, from: closeCoverage.from, until: closeCoverage.until,
    }),
    actions: row.status === 'pending' ? [
      financeAction('approved', approval('child.approvalGate.approve'),
        !access.canDecide || !(command.action === 'close' ? access.canClose : access.canWrite)),
      financeAction('declined', decision('decline'), !access.canDecide),
    ] : [],
  }
}

export function ledgerRecordForm(action: 'setup' | 'account' | 'close' | 'reverse', state: {
  values: ReadonlyMap<string, string>; today?: string; opensOn?: string
}, t: FinanceText) {
  const labels = { setup: 'createBooks', account: 'addAccount', close: 'closePeriod', reverse: 'reverseJournal' } as const
  const label = t('ledger.' + labels[action])
  const required = (id: string, key: string, details: Partial<FinanceField> = {}, initial = '') =>
    financeField(id, t('ledger.' + key), state.values.get(id) ?? initial, { required: true, ...details })
  const choice = (id: string, key: string, options: { id: string; label: string }[]) =>
    required(id, key, { control: 'choice', options: [{ id: '', label: t('ledger.choose') }, ...options] })
  const fields = action === 'setup' ? [
    choice('currency', 'currency', FinanceCurrencySchema.options.map(id => ({ id, label: id }))),
    required('opensOn', 'opensOn', { control: 'calendar', input: 'date' }, state.today),
  ] : action === 'account' ? [
    required('code', 'code', { maxLength: 24 }),
    required('name', 'name', { maxLength: 240 }),
    choice('kind', 'accountKind', GeneralLedgerAccountKindSchema.options.map(id => ({ id, label: t('ledger.' + id) }))),
  ] : [
    required('date', action === 'close' ? 'closeThrough' : 'effectiveDate', { control: 'calendar', input: 'date', minDate: state.opensOn }),
    required('memo', 'reason', { maxLength: 240 }),
  ]
  return {
    form: { title: label, submitLabel: label, fields,
      context: action === 'close' ? t('ledger.closeHelp') : action === 'reverse' ? t('ledger.reverseHelp') : undefined,
    } satisfies FinanceFormModel,
  }
}

export function ledgerSubmit(label: string, busy: boolean, ready: boolean, error: string, t: FinanceText) {
  return { action: financeAction('submit', label, busy || !ready),
    notice: error ? t('ledger.errors.' + error) : undefined }
}

type JournalSource = z.infer<typeof GeneralLedgerSourcePageSchema>['rows'][number]
type JournalAccount = z.infer<typeof GeneralLedgerWorkspaceSchema>['accounts'][number]
type Counterpart = z.infer<typeof GeneralLedgerCounterpartsSchema>['rows'][number]

export function ledgerJournalForm(input: {
  values: ReadonlyMap<string, string>; lines: readonly number[]; accounts: readonly JournalAccount[];
  today: string; opensOn?: string; currency: string; source?: JournalSource; aliases: readonly Counterpart[];
  counterpart: string; priorPeriod: boolean;
}, t: FinanceText) {
  const { values, source, aliases } = input
  const required = (id: string, label: string, initial = '', details: Partial<FinanceField> = {}) =>
    financeField(id, label, values.get(id) ?? initial, { required: true, ...details })
  const choose = { id: '', label: t('ledger.choose') }
  const enumOptions = (ids: readonly string[]) => ids.map(id => ({ id, label: t('ledger.' + id) }))
  const date = required('date', t('ledger.effectiveDate'), input.today, { control: 'calendar', input: 'date', minDate: input.opensOn })
  const header = [
    ...(!source ? [required('kind', t('ledger.journalKind'), 'manual', {
      control: 'choice', options: enumOptions(GeneralLedgerJournalKindSchema.options),
    }), date] : []),
  ]
  const options = aliases.map(item => ({ id: item.ref.id,
    label: item.journalId ? item.label + ' · ' + t('ledger.posted') : item.label, disabled: Boolean(item.journalId) }))
  const alias = aliases.length ? financeField('alias', t('ledger.samePayment'), input.counterpart, {
    control: 'choice', hint: t('ledger.samePaymentHelp'),
    options: [choose, ...options, { id: 'separate', label: t('ledger.keepSeparate') }],
  }) : undefined
  const details = [
    ...(input.priorPeriod ? [date, required('priorPeriodReason', t('ledger.priorPeriodReason'), '', { maxLength: 240 })] : []),
    ...(input.counterpart === 'separate' ? [required('distinctReason', t('ledger.reason'), '', { maxLength: 240 })] : []),
    required('memo', t('ledger.memo'), source?.label, { maxLength: 240 }),
  ]
  const lines = input.lines.map((id, position) => ({
    id, title: t('ledger.line', { number: position + 1 }),
    remove: input.lines.length > 2 ? financeAction('remove', t('ledger.removeLine')) : undefined,
    fields: [
      required('account-' + id, t('ledger.account'), '', { control: 'choice',
        options: [choose, ...input.accounts.map(account => ({ id: account.id, label: account.code + ' ' + account.name }))] }),
      required('side-' + id, t('ledger.side'), position ? 'credit' : 'debit',
        { control: 'choice', options: enumOptions(['debit', 'credit']) }),
      required('amount-' + id, t('ledger.amount', { currency: input.currency }), source?.postingAmount ?? '',
        { control: 'decimal', maxLength: 22, currency: input.currency }),
    ],
  }))
  const submitLabel = t('ledger.post')
  return {
    form: { title: submitLabel, submitLabel,
      fields: [...header, ...(alias ? [alias] : []), ...details, ...lines.flatMap(line => line.fields)],
      notice: input.priorPeriod ? t('ledger.priorPeriodHelp') : undefined,
    } satisfies FinanceFormModel,
    header, alias, details, lines,
    excludedAliases: options.filter(option => option.disabled).map(option => option.id),
    add: input.lines.length < 100 ? financeAction('add', t('ledger.addLine')) : undefined,
    sourceEvidence: source ? [
      [source.label, source.date, source.amount + ' ' + source.currency].join(' · '),
      ...(source.rate ? [t('ledger.rate', { rate: source.rate.value, source: source.rate.source })] : []),
      t('ledger.sourcePostingAmount', { amount: source.postingAmount ?? '', currency: input.currency }),
    ] : [],
  }
}

type LedgerBook = NonNullable<z.infer<typeof GeneralLedgerWorkspaceSchema>['book']>

export function ledgerSourceFilter(kind: GeneralLedgerSourceKind, t: FinanceText) {
  return financeField('sourceKind', t('ledger.sourceType'), kind, {
    control: 'choice', options: GeneralLedgerSourceKindSchema.options.map(id => ({ id, label: t('ledger.' + id) })),
  })
}

export function ledgerSourceTable(rows: readonly JournalSource[], book: LedgerBook, canPost: boolean, t: FinanceText) {
  const reviewable = (row: JournalSource) => Boolean(!row.journalId && canPost
    && row.postingAmount && /[1-9]/.test(row.postingAmount) && row.date >= book.opensOn)
  const status = (row: JournalSource) => {
    if (row.journalId) return row.postedBySequence ? 'posted' : 'postedLater'
    if (row.date < book.opensOn) return 'beforeOpening'
    if (!row.postingAmount) return 'unmapped'
    if (book.closedThrough && row.date <= book.closedThrough) return 'closedSource'
    return 'unposted'
  }
  const model: FinanceTableModel = {
    title: t('ledger.sources'), emptyLabel: t('ledger.noSources'),
    columns: [
      { id: 'source', label: t('ledger.source'), numeric: false },
      { id: 'date', label: t('ledger.effectiveDate'), numeric: false },
      { id: 'amount', label: t('cash.amount'), numeric: true },
      { id: 'status', label: t('ledger.status'), numeric: false },
    ],
    rows: rows.map(row => ({
      id: row.ref.id, cells: [row.label, row.date, row.amount + ' ' + row.currency, t('ledger.' + status(row))],
      openLabel: row.journalId ? t('ledger.viewJournal') : reviewable(row) ? t('ledger.reviewSource') : undefined,
    })),
  }
  return { model, settings: rows.some(row => !row.journalId && row.postingAmount === null) }
}

export function ledgerJournalFacts(journal: z.infer<typeof GeneralLedgerJournalSchema>['journal'], locale: string, t: FinanceText): FinanceFactGroup {
  return {
    id: 'journal', title: journal.memo ?? '',
    facts: [
      { label: t('ledger.effectiveDate'), value: journal.date ?? '' },
      { label: t('ledger.recorded'), value: new Date(journal.recordedAt).toLocaleString(locale) },
      { label: t('ledger.actor'), value: journal.actorId },
      { label: t('ledger.sequence'), value: journal.sequence },
      ...(journal.priorPeriodSource ? [
        { label: t('ledger.sourceDate'), value: journal.priorPeriodSource.sourceDate },
        { label: t('ledger.priorPeriodReason'), value: journal.priorPeriodSource.reason },
      ] : []),
    ],
  }
}

export function ledgerCloseEvidence(
  review: Pick<z.infer<typeof GeneralLedgerCloseReviewSchema>, 'pending' | 'from' | 'until' | 'hash'>,
  acknowledged: string | undefined, t: FinanceText,
) {
  return {
    notice: t('ledger.closeCoverage', { count: review.pending, from: review.from, until: review.until }),
    sources: financeAction('sources', t('ledger.sources')),
    acknowledgement: review.pending > 0 ? {
      label: t('ledger.acknowledgeCloseCoverage'), checked: acknowledged === review.hash,
    } : undefined,
  }
}
