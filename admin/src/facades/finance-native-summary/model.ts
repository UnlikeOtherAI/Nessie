import { FINANCE_CURRENCY_PRECISION, FinanceMoneySchema, type FinanceCurrency,
  type FinanceNativeInvoiceBalance, type FinanceClientRef } from '@nessie/schemas'
import { FinanceScheduleOutputSchema, type FinanceScheduleOutput } from '@nessie/schemas/finance-schedule'
import { FinanceNativeDisputePrefixSchema } from '@nessie/schemas/finance-native-disputes'
import type { FinanceNativeTransportContext } from '@nessie/schemas/finance-native-transport'
import { sameFinanceReference } from '../finance-clients/model'

export type NativeSummaryPoint = Readonly<{ ledgerId: string; organizationId: string; teamId: string;
  throughSequence: string; knownThrough: string; effectiveThrough: string }>
export type NativeSummaryFilter = { basis: 'reviewed_association'; client: FinanceClientRef } | null
export type NativeCurrencyBalance = { currency: FinanceCurrency; gross: string; activePayments: string;
  activeCredits: string; outstanding: string }
export const canReadNativeSummary = (context: Pick<FinanceNativeTransportContext, 'admittedActions'>) =>
  ['finance_invoice', 'finance_credit', 'finance_settlement'].every(resourceType =>
    context.admittedActions.some(item => item.resourceType === resourceType && item.action === 'view'))
export const summaryUnits = (amount: string, currency: FinanceCurrency) => {
  const [whole = '', fraction = ''] = amount.split('.')
  return BigInt(whole + fraction.padEnd(FINANCE_CURRENCY_PRECISION[currency], '0'))
}
export const summaryAmount = (units: bigint, currency: FinanceCurrency) => {
  const precision = FINANCE_CURRENCY_PRECISION[currency]
  const sign = units < 0n ? '-' : ''
  const digits = (units < 0n ? -units : units).toString().padStart(precision + 1, '0')
  return sign + (precision ? digits.slice(0, -precision) + '.' + digits.slice(-precision) : digits)
}
export const nativeSummaryFilter = (client?: FinanceClientRef): NativeSummaryFilter =>
  client ? { basis: 'reviewed_association', client } : null
export const sameSummaryPoint = (a: NativeSummaryPoint, b: NativeSummaryPoint) =>
  a.ledgerId === b.ledgerId && a.organizationId === b.organizationId && a.teamId === b.teamId
  && a.throughSequence === b.throughSequence && a.knownThrough === b.knownThrough
  && a.effectiveThrough === b.effectiveThrough
type ReadFilter = { basis: 'reviewed_association' | 'economic_debtor'; client: FinanceClientRef } | null
export const sameSummaryFilter = (a: ReadFilter, b: ReadFilter) =>
  a === null || b === null ? a === b : a.basis === b.basis && sameFinanceReference(a.client, b.client)

/** Summary arithmetic stays exact above JavaScript's safe integer range. No FX conversion. */
export const sumNativeBalances = (balances: readonly FinanceNativeInvoiceBalance[]): NativeCurrencyBalance[] => {
  const result = new Map<FinanceCurrency, { gross: bigint; activePayments: bigint;
    activeCredits: bigint; outstanding: bigint }>()
  const ids = new Set<string>()
  for (const balance of balances) {
    if (ids.has(balance.invoiceId)) throw new Error('Duplicate native invoice balance')
    ids.add(balance.invoiceId)
    const currency = balance.gross.currency
    const current = result.get(currency) ?? { gross: 0n, activePayments: 0n, activeCredits: 0n, outstanding: 0n }
    for (const key of ['gross', 'activePayments', 'activeCredits', 'outstanding'] as const) {
      const money = FinanceMoneySchema.parse(balance[key])
      if (money.currency !== currency || money.amount.startsWith('-')) throw new Error('Invalid native balance')
      current[key] += summaryUnits(money.amount, currency)
    }
    if (current.gross !== current.activePayments + current.activeCredits + current.outstanding)
      throw new Error('Native balances do not conserve principal')
    result.set(currency, current)
  }
  return [...result].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amounts]) => {
    const text = (units: bigint) => summaryAmount(units, currency)
    return { currency, gross: text(amounts.gross), activePayments: text(amounts.activePayments),
      activeCredits: text(amounts.activeCredits), outstanding: text(amounts.outstanding) }
  })
}

/** Complete recorded balances do not imply complete dispute or schedule evidence. */
export const admitNativeSchedule = (value: unknown, point: NativeSummaryPoint,
  filter: NativeSummaryFilter, invoiceIds: readonly string[], disputePrefix: unknown = null): FinanceScheduleOutput => {
  const output = FinanceScheduleOutputSchema.parse(value)
  const population = output.population
  if (output.organizationId !== point.organizationId || output.teamId !== point.teamId
    || output.scenario !== null || output.target !== 'contractual_receivables'
    || output.scheduleAsOfInstant !== point.knownThrough || point.knownThrough !== point.effectiveThrough
    || !sameSummaryFilter(population.clientFilter ? { basis: 'reviewed_association', client: population.clientFilter }
      : null, filter) || new Set(population.documentIds).size !== invoiceIds.length
    || population.documentIds.length !== invoiceIds.length
    || invoiceIds.some(id => !population.documentIds.includes(id))) throw new Error('Native schedule scope mismatch')
  const sourceIds = output.sources.map(source => source.sourceId)
  if (new Set(sourceIds).size !== sourceIds.length || population.sourceIds.length !== sourceIds.length
    || new Set(population.sourceIds).size !== sourceIds.length
    || sourceIds.some(id => !population.sourceIds.includes(id))) throw new Error('Native schedule source mismatch')
  if (new Set(output.contributions.map(item => item.document.documentId)).size !== invoiceIds.length
    || output.contributions.length !== invoiceIds.length
    || output.contributions.some(item => !invoiceIds.includes(item.document.documentId)))
    throw new Error('Native schedule population mismatch')
  for (const contribution of output.contributions) {
    const document = contribution.document
    const source = output.sources.find(item => item.sourceId === document.sourceId)
    if (!source || document.generation !== source.generation || document.sourceDocumentId !== document.documentId
      || document.canonicalDocumentId !== document.documentId
      || document.authority.ledger.kind !== 'native' || document.authority.ledger.ledgerId !== point.ledgerId
      || document.authority.ledger.organizationId !== point.organizationId
      || document.authority.ledger.teamId !== point.teamId)
      throw new Error('Native schedule contribution mismatch')
  }
  for (const source of output.sources) {
    if (source.authority.ledger.kind !== 'native' || source.authority.ledger.ledgerId !== point.ledgerId
      || source.authority.ledger.organizationId !== point.organizationId
      || source.authority.ledger.teamId !== point.teamId || source.originCommittedSequence !== point.throughSequence)
      throw new Error('Native schedule source mismatch')
    for (const coverage of Object.values(source.components)) {
      if (coverage.committedSequence !== point.throughSequence || coverage.knownThrough !== point.knownThrough
        || coverage.effectiveThrough !== point.effectiveThrough) throw new Error('Native schedule boundary mismatch')
    }
  }
  if (output.sources.some(source => source.components.dispute.state === 'complete')) {
    const prefix = FinanceNativeDisputePrefixSchema.parse(disputePrefix)
    if (!sameSummaryPoint(prefix.coverage, point) || prefix.invoiceIds.length !== invoiceIds.length
      || invoiceIds.some(id => !prefix.invoiceIds.includes(id))) throw new Error('Native dispute prefix mismatch')
    for (const invoice of prefix.invoices) {
      const contribution = output.contributions.find(item => item.document.documentId === invoice.invoiceId)
      if (!contribution || contribution.sourceDocumentVersion !== invoice.invoiceEvidenceHash
        || contribution.currency !== invoice.disputedGross.currency) throw new Error('Native dispute invoice mismatch')
    }
    for (const source of output.sources) {
      if (source.components.dispute.state !== 'complete') continue
      const expected = output.contributions.filter(item => item.document.sourceId === source.sourceId)
        .map(item => 'native-dispute-prefix:' + prefix.coverage.commitment + ':' + item.document.documentId)
      const actual = source.components.dispute.eventIds
      if (actual.length !== expected.length || new Set(actual).size !== actual.length
        || expected.some(id => !actual.includes(id))) throw new Error('Native dispute projection mismatch')
    }
  }
  return output
}
export const nativeScheduleComplete = (output: FinanceScheduleOutput): boolean =>
  (output.state === 'complete' || output.state === 'complete_zero') && output.reconciliation.state === 'exact'
  && output.freshness === 'complete' && output.population.coverage === 'complete'
  && output.sources.every(source => Object.values(source.components).every(component => component.state === 'complete'))
