import type { FinanceClientRef, FinanceNativeDocument, FinanceNativeSettlement } from '@nessie/schemas'
import type { FinanceFact, FinanceTableModel } from '../../lib/interface/catalogue.generated'
import { financeClientPath } from '../finance-clients/model'
import { formatFinanceDisplayMoney } from '../finance-display-money'
import { financeAction, financeDestination, financeField, type FinanceText } from '../finance-presentation'
import { settlementPath } from './boundary'
import type { SettlementAttempt } from './attempts'
import type { SettlementBuffer, SettlementMode } from './buffer'
import type { SettlementInventory, SettlementSourceRead } from './contracts'

export const settlementPageSize = 25
export const settlementDebtorDestination = (reference: FinanceClientRef, active: boolean, t: FinanceText) =>
  financeDestination('debtor', t('openDebtor'), financeClientPath(reference), !active)
const invoicePath = (invoiceId: string) => '/finance/live/invoices/' + encodeURIComponent(invoiceId)

export function settlementInventoryPresentation(input: {
  page?: SettlementInventory; pageIndex: number; active: boolean; filtered: boolean; canRecord: boolean
  effectsUnavailable: boolean; recording: boolean
}, locale: string, t: FinanceText) {
  const { page, pageIndex, active, canRecord } = input
  const table: FinanceTableModel = {
    title: t('title'), emptyLabel: t('empty'),
    columns: [
      { id: 'reference', label: t('fields.evidence'), numeric: false },
      { id: 'debtor', label: t('fields.debtor'), numeric: false },
      { id: 'received', label: t('received'), numeric: false },
      { id: 'payer', label: t('fields.payer'), numeric: false },
      { id: 'money', label: t('recordedCash'), numeric: true },
    ],
    rows: page?.settlements.map(({ value }) => ({ id: value.id, openLabel: t('open'),
      cells: [value.evidence.reference, t('openDebtor'), value.receivedDate, value.payer.description,
        formatFinanceDisplayMoney(value.money, locale)],
    })) ?? [],
  }
  return {
    title: table.title, back: financeDestination('back', t('title'), '/finance'),
    intro: t(input.effectsUnavailable ? 'readOnlyIntro' : 'inventoryIntro'),
    filterNotice: input.filtered ? t('filtered') : null,
    record: canRecord ? financeAction('settlement.record', t('actions.settlement.record'), !active) : null,
    refresh: financeAction('refresh', t('refresh')), recording: input.recording && canRecord,
    inventory: page ? {
      table, coverage: t(page.pageCoverage === 'page' ? 'pageCoverage' : 'coverage'),
      rows: page.settlements.map(({ value }) => ({ id: value.id,
        open: financeDestination('open', t('open'), settlementPath(value.id), !active),
        debtor: settlementDebtorDestination(value.economicDebtor, active, t),
      })),
      pagination: { canNext: Boolean(page.nextCursor), canPrevious: pageIndex > 0,
        page: pageIndex, pageCount: pageIndex + (page.nextCursor ? 2 : 1), pageSize: settlementPageSize,
        positionLabel: t('page', { page: pageIndex + 1 }) },
    } : null,
  }
}

export function settlementReceiptPresentation(record: FinanceNativeSettlement | SettlementSourceRead['record']['value'],
  includeAmount: boolean, active: boolean, locale: string, t: FinanceText) {
  const facts: FinanceFact[] = 'payer' in record ? [
    { label: t('fields.payer'), value: record.payer.description },
    { label: t('received'), value: record.receivedDate },
    ...(includeAmount ? [{ label: t('recordedCash'), value: formatFinanceDisplayMoney(record.money, locale) }] : []),
  ] : []
  return {
    title: 'number' in record ? record.number : record.evidence.reference, facts,
    debtorMeaning: t('debtorMeaning'),
    debtor: settlementDebtorDestination(record.economicDebtor, active, t),
  }
}

export function settlementCapacityPresentation(
  data: SettlementSourceRead, historical: boolean, locale: string, t: FinanceText,
) {
  return {
    title: t(historical ? 'historicalCapacity' : 'currentCapacity'),
    meaning: t(data.capacity.source.kind === 'settlement' ? 'cashMeaning' : 'creditMeaning'),
    facts: (['original', 'activeAllocated', 'recordedRefunds', 'available'] as const).map(key => ({
      label: t('capacity.' + key), value: formatFinanceDisplayMoney(data.capacity[key], locale),
    })),
    known: { label: t('knownBy'), value: data.coverage.point.knownThrough },
    effective: { label: t('effectiveBy'), value: data.coverage.point.effectiveThrough },
    coverage: t('coverage'),
  }
}

type CashField = 'amount' | 'currency' | 'date' | 'payerDescription' | 'reason' | 'disputedAmount'
const evidenceMode = (mode: SettlementMode) => mode === 'settlement.record' || mode === 'refund.record'

export function settlementFormPresentation(mode: SettlementMode, buffer: SettlementBuffer, input: {
  active: boolean; ready: boolean; blocked: boolean; clientPicker: boolean; evidencePicker: boolean
  currency?: string; problem: string | null
}, t: FinanceText) {
  const field = (id: CashField) => financeField(id, t('fields.' + id), buffer[id], {
    control: id === 'date' ? 'calendar' : id === 'amount' || id === 'disputedAmount' ? 'decimal' : 'text',
    input: id === 'date' ? 'date' : undefined,
    maxLength: id === 'currency' ? 3 : id === 'amount' || id === 'disputedAmount' ? 100 : 500,
  })
  const clientDisabled = !input.clientPicker || !input.active
  return {
    title: t('actions.' + mode),
    parties: mode === 'settlement.record' ? {
      debtor: { label: t('fields.debtor'), value: buffer.debtor?.label ?? t('missingDebtor'),
        choose: financeAction('debtor', t('chooseDebtor'), clientDisabled) },
      payer: { label: t('fields.payer'), value: buffer.payer?.label ?? t('unlinkedPayer'),
        choose: input.clientPicker ? financeAction('payer', t('choosePayer'), clientDisabled) : null,
        unlink: buffer.payer ? financeAction('unlinkPayer', t('unlinkPayer')) : null },
      description: field('payerDescription'),
    } : null,
    amount: mode === 'allocation.reverse' ? null : {
      value: field('amount'), currency: mode === 'settlement.record' ? field('currency') : input.currency,
    },
    date: field('date'),
    reason: mode === 'allocation.reverse' ? { field: field('reason'), notice: t('fullReversal') } : null,
    dispute: mode === 'allocation.create' ? { field: field('disputedAmount'), notice: t('unknownDispute') } : null,
    evidence: evidenceMode(mode) ? { label: t('fields.evidence'), value: buffer.evidence?.label ?? t('missingEvidence'),
      choose: financeAction('evidence', t('chooseEvidence'), !input.evidencePicker || !input.active) } : null,
    problem: input.problem,
    review: financeAction('review', t('review'), !input.active || !input.ready || input.blocked),
  }
}

export function settlementReviewPresentation(
  mode: SettlementMode, words: SettlementBuffer, currency: string | undefined,
  destination: string | undefined, busy: boolean, t: FinanceText,
) {
  const facts: FinanceFact[] = []
  if (destination) facts.push({ label: t('destination'), value: destination })
  if (mode === 'settlement.record') facts.push(
    { label: t('fields.debtor'), value: words.debtor?.label ?? '' },
    { label: t('fields.payer'), value: words.payerDescription },
  )
  const amount = mode === 'allocation.reverse' ? t('fullReversal') : words.amount + ' ' +
    (mode === 'settlement.record' ? words.currency : currency ?? '')
  const details: FinanceFact[] = [{ label: t('fields.date'), value: words.date }]
  if (mode === 'allocation.create') details.push({ label: t('fields.disputedAmount'),
    value: words.disputedAmount === '' ? t('notKnown') : words.disputedAmount + ' ' + (currency ?? '') })
  if (evidenceMode(mode) && words.evidence) details.push({ label: t('fields.evidence'),
    value: words.evidence.label + ' · ' + words.evidence.evidence.reference })
  return {
    title: t('reviewTitle'), action: t('actions.' + mode), facts, amount, details,
    reason: mode === 'allocation.reverse' ? words.reason : null,
    meaning: t(mode === 'allocation.create' ? 'allocationMeaning' : mode === 'allocation.reverse'
      ? 'reversalMeaning' : mode === 'refund.record' ? 'refundMeaning' : 'recordMeaning'),
    confirm: financeAction('confirm', t('confirm'), busy),
  }
}

export function settlementDetailActions(input: {
  active: boolean; canAllocate: boolean; canRefund: boolean; selected: 'allocate' | 'refund' | null
}, t: FinanceText) {
  return {
    allocate: input.canAllocate ? financeAction('allocate', t('actions.allocation.create'), !input.active) : null,
    refund: input.canRefund ? financeAction('refund', t('actions.refund.record'), !input.active) : null,
    refresh: financeAction('refresh', t('refresh')), selected: input.selected,
  }
}

export function settlementPendingPresentation(attempt: SettlementAttempt, busy: boolean, canRetry: boolean,
  locale: string, t: FinanceText) {
  const command = attempt.command
  return {
    title: t('pendingAttempt'), type: { label: t('originalAttempt'), value: t('actions.' + attempt.action) },
    amount: 'money' in command ? formatFinanceDisplayMoney(command.money, locale) : null,
    date: 'receivedDate' in command ? command.receivedDate : 'effectiveDate' in command ? command.effectiveDate
      : 'refundedDate' in command ? command.refundedDate : null,
    evidence: 'evidence' in command ? command.evidence.reference : null,
    payer: 'payer' in command ? { label: t('fields.payer'), value: command.payer.description } : null,
    reason: 'reason' in command ? command.reason : null,
    debtor: 'debtor' in command ? settlementDebtorDestination(command.debtor, !busy, t) : null,
    invoice: attempt.action === 'allocation.create' ? financeDestination('invoice', t('viewInvoice'),
      invoicePath(attempt.command.invoiceId)) : null,
    recover: financeAction('recover', t('recover'), busy),
    retry: canRetry ? financeAction('retry', t('retryExact'), busy) : null,
  }
}

export function settlementActivityPresentation(
  current: SettlementSourceRead, allocationPage: number, refundPage: number,
  canReverse: boolean, active: boolean, locale: string, t: FinanceText,
) {
  const allocations = current.allocations.slice(
    allocationPage * settlementPageSize, (allocationPage + 1) * settlementPageSize,
  )
  const refunds = current.refunds.slice(refundPage * settlementPageSize, (refundPage + 1) * settlementPageSize)
  const allocationsTable: FinanceTableModel = {
    title: t('allocations'), emptyLabel: t('noAllocations'),
    columns: [
      { id: 'amount', label: t('fields.amount'), numeric: true },
      { id: 'date', label: t('effectiveDate'), numeric: false },
      { id: 'state', label: t('status'), numeric: false },
      { id: 'actions', label: t('invoice'), numeric: false },
    ],
    rows: allocations.map(({ value, reversal }) => ({ id: value.id, cells: [
      formatFinanceDisplayMoney(value.money, locale), value.effectiveDate,
      reversal ? t('reversedOn', { date: reversal.value.effectiveDate }) : t('activeAllocation'), t('viewInvoice'),
    ] })),
  }
  const refundsTable: FinanceTableModel = {
    title: t('refunds'), emptyLabel: t('noRefunds'),
    columns: [
      { id: 'amount', label: t('fields.amount'), numeric: true },
      { id: 'date', label: t('refundDate'), numeric: false },
      { id: 'evidence', label: t('fields.evidence'), numeric: false },
    ],
    rows: refunds.map(({ value }) => ({ id: value.id,
      cells: [formatFinanceDisplayMoney(value.money, locale), value.refundedDate, value.evidence.reference],
    })),
  }
  const pagination = (page: number, count: number) => {
    const pageCount = Math.ceil(count / settlementPageSize)
    return { page, pageCount, pageSize: settlementPageSize, canNext: page + 1 < pageCount, canPrevious: page > 0 }
  }
  return {
    allocations: { table: allocationsTable, pagination: pagination(allocationPage, current.allocations.length),
      actions: allocations.map(({ value, reversal }) => ({ id: value.id,
        invoice: financeDestination('invoice', t('viewInvoice'), invoicePath(value.invoiceId), !active),
        reverse: !reversal && canReverse
          ? financeAction('allocation.reverse', t('actions.allocation.reverse'), !active) : null,
      })) },
    refunds: { table: refundsTable, meaning: t('refundMeaning'), pagination: pagination(refundPage, current.refunds.length) },
  }
}

export function settlementInvoiceChoicePresentation(documents: readonly FinanceNativeDocument[],
  current: SettlementSourceRead, selectedId: string, locale: string, t: FinanceText) {
  const options = documents.filter(document => document.kind === 'invoice'
    && document.calculation.currency === current.compatibility.currency
    && document.authority.issuer.issuerId === current.compatibility.authority.issuer.issuerId).map(document => ({
    id: document.id, label: document.number + ' · ' + formatFinanceDisplayMoney({
      amount: document.calculation.grossAmount, currency: document.calculation.currency,
    }, locale),
  }))
  return {
    title: t('chooseInvoice'), description: t('allocationChoice'), empty: options.length ? null : t('noInvoices'),
    field: financeField('invoice', t('invoice'), selectedId, { control: 'choice', options: [
      { id: '', label: t('chooseInvoice') }, ...options,
    ] }),
  }
}

export function settlementHistoryPresentation(known: string, effective: string, active: boolean, t: FinanceText) {
  return {
    title: t('history'), hint: t('historyHint'),
    fields: [
      financeField('known', t('knownByUtc'), known, { control: 'calendar', input: 'datetime-local' }),
      financeField('effective', t('effectiveByUtc'), effective, { control: 'calendar', input: 'datetime-local' }),
    ],
    read: financeAction('read', t('readHistory'), !active),
  }
}
