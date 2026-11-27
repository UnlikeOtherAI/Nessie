import type { FinanceNativeInvoiceBalance, FinanceNativeDocument } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import type { FinanceScheduleOutput } from '@nessie/schemas/finance-schedule'
import { NativeSummaryInventorySchema, NativeSummaryBalanceReadSchema, NativeSummaryScheduleReadSchema } from './contracts'
import { sameSummaryPoint, sameSummaryFilter, sumNativeBalances, admitNativeSchedule,
  type NativeSummaryPoint, type NativeSummaryFilter, type NativeCurrencyBalance } from './model'
import { sameFinanceReference } from '../finance-clients/model'
import { readNativeClientPosition, type NativeClientPosition, type NativeClientPositionTransport } from './client-position'

export type NativeSummarySnapshot = Pick<NativeSummaryPoint, 'ledgerId' | 'throughSequence'
  | 'knownThrough' | 'effectiveThrough'>
export type NativeSummaryTransport = {
  listInvoices: (input: { snapshot: { ledgerId: string } | NativeSummarySnapshot; kind: 'invoice';
    filter: NativeSummaryFilter; limit: number; cursor?: string }) => Promise<unknown>
  getInvoiceBalance: (input: { snapshot: NativeSummarySnapshot; invoiceId: string }) => Promise<unknown>
  getSchedule: (input: { snapshot: NativeSummarySnapshot; filter: NativeSummaryFilter }) => Promise<unknown>
  clientPosition?: NativeClientPositionTransport
}
export type NativeSummary = { point: NativeSummaryPoint; filter: NativeSummaryFilter;
  balances: NativeCurrencyBalance[]; invoiceIds: string[];
  clientPosition?: NativeClientPosition;
  schedule: { state: 'read'; output: FinanceScheduleOutput } | { state: 'unavailable' } }
export class NativeSummaryLimitError extends Error {}
const snapshotInput = (point: NativeSummaryPoint) => ({ ledgerId: point.ledgerId,
  throughSequence: point.throughSequence, knownThrough: point.knownThrough, effectiveThrough: point.effectiveThrough })
const validateDocument = (document: FinanceNativeDocument, point: NativeSummaryPoint,
  filter: NativeSummaryFilter) => {
  const ledger = document.authority.ledger
  if (document.kind !== 'invoice' || ledger.kind !== 'native' || ledger.ledgerId !== point.ledgerId
    || ledger.organizationId !== point.organizationId || ledger.teamId !== point.teamId
    || (filter && !sameFinanceReference(document.association.client, filter.client)))
    throw new Error('Native invoice scope mismatch')
}
/** Complete bounded population only. A page, failed balance or mixed boundary never becomes a total. */
export const loadFinanceNativeSummary = async (transport: NativeSummaryTransport,
  scope: { organizationId: string; teamId: string; ledgerId: string },
  filter: NativeSummaryFilter, current: () => boolean): Promise<NativeSummary> => {
  const ensureCurrent = () => { if (!current()) throw new DOMException('Retired Finance summary', 'AbortError') }
  if (filter && (filter.client.organizationId !== scope.organizationId || filter.client.teamId !== scope.teamId))
    throw new Error('Native summary filter scope mismatch')
  let point: NativeSummaryPoint | undefined
  let sourceIdentity: string | undefined
  let cursor: string | undefined
  const cursors = new Set<string>()
  const documents = new Map<string, FinanceNativeDocument>()
  // Ten 100-row pages match the native schedule's 1000-document bound.
  for (let pageNumber = 0; pageNumber < 10; pageNumber++) {
    ensureCurrent()
    const page = NativeSummaryInventorySchema.parse(await transport.listInvoices({
      snapshot: point ? snapshotInput(point) : { ledgerId: scope.ledgerId }, kind: 'invoice', filter,
      limit: 100, ...(cursor ? { cursor } : {}) }))
    ensureCurrent()
    const received = page.snapshot
    if (received.organizationId !== scope.organizationId || received.teamId !== scope.teamId
      || received.ledgerId !== scope.ledgerId || !sameSummaryFilter(page.filter, filter)
      || !sameSummaryPoint(received, page.coverage.point) || (point && !sameSummaryPoint(received, point))
      || page.page.throughSequence !== received.throughSequence || received.knownThrough !== received.effectiveThrough
      || (sourceIdentity && sourceIdentity !== page.sourceIdentity)) throw new Error('Native summary boundary mismatch')
    sourceIdentity = page.sourceIdentity
    point = received
    for (const document of page.page.documents) {
      validateDocument(document, point, filter)
      if (documents.has(document.id)) throw new Error('Duplicate native summary invoice')
      documents.set(document.id, document)
    }
    if (page.page.coverage === 'exhausted') {
      if (page.nextCursor !== null || page.page.nextAfterId !== null) throw new Error('Invalid native summary exhaustion')
      break
    }
    if (!page.nextCursor || page.page.documents.length !== 100 || cursors.has(page.nextCursor)
      || page.page.nextAfterId !== page.page.documents.at(-1)?.id) throw new Error('Invalid native summary cursor')
    if (pageNumber === 9) throw new NativeSummaryLimitError('Native summary population exceeds 1000 invoices')
    cursor = page.nextCursor
    cursors.add(cursor)
  }
  if (!point) throw new Error('Missing native summary boundary')
  const fixedPoint = point
  const balances: FinanceNativeInvoiceBalance[] = []
  const values = [...documents.values()]
  // Bounded batches avoid opening one request per invoice simultaneously.
  for (let index = 0; index < values.length; index += 4) {
    ensureCurrent()
    const batch = await Promise.all(values.slice(index, index + 4).map(async document => {
      const read = NativeSummaryBalanceReadSchema.parse(await transport.getInvoiceBalance({
        snapshot: snapshotInput(fixedPoint), invoiceId: document.id }))
      ensureCurrent()
      validateDocument(read.document.value, fixedPoint, filter)
      if (!sameSummaryPoint(read.coverage.point, fixedPoint) || read.balance.invoiceId !== document.id
        || read.document.value.id !== document.id || read.document.value.evidenceHash !== document.evidenceHash
        || read.document.value.association.revision !== document.association.revision
        || read.balance.throughSequence !== fixedPoint.throughSequence
        || read.balance.gross.currency !== document.calculation.currency
        || read.balance.gross.amount !== document.calculation.grossAmount)
        throw new Error('Native summary balance mismatch')
      return read.balance
    }))
    balances.push(...batch)
  }
  ensureCurrent()
  const currencyBalances = sumNativeBalances(balances)
  const invoiceIds = values.map(document => document.id)
  let schedule: NativeSummary['schedule'] = { state: 'unavailable' }
  try {
    const read = NativeSummaryScheduleReadSchema.parse(await transport.getSchedule({
      snapshot: snapshotInput(fixedPoint), filter }))
    ensureCurrent()
    if (!sameSummaryPoint(read.coverage.point, fixedPoint)) throw new Error('Native schedule boundary mismatch')
    const output = admitNativeSchedule(read.output, fixedPoint, filter, invoiceIds, read.disputePrefix)
    const completeDisputes = output.sources.some(source => source.components.dispute.state === 'complete')
    if (completeDisputes !== (read.coverage.disputes === 'complete') || completeDisputes !== Boolean(read.disputePrefix))
      throw new Error('Native dispute coverage mismatch')
    if (output.reconciliation.state === 'exact') {
      const units = (text: string) => { const [whole = '', fraction = ''] = text.split('.')
        return BigInt(whole + fraction.padEnd(3, '0')) }
      const totals = output.reconciliation.currencies
      if (totals.length !== currencyBalances.length || currencyBalances.some(balance => {
        const total = totals.find(item => item.currency === balance.currency)
        return !total || units(total.outstanding.amount) !== units(balance.outstanding)
      })) throw new Error('Native schedule does not reconcile to recorded balances')
    }
    schedule = { state: 'read', output }
  } catch { ensureCurrent() }
  const result = { point: fixedPoint, filter, balances: currencyBalances, invoiceIds, schedule }
  if (!filter) return result
  let clientPosition: NativeClientPosition = { state: 'unavailable' }
  if (transport.clientPosition) {
    try {
      clientPosition = await readNativeClientPosition(transport.clientPosition, fixedPoint, snapshotInput(fixedPoint),
        filter.client, documents, currencyBalances, ensureCurrent)
    } catch (error) {
      ensureCurrent()
      if (error instanceof ApiClientError && (error.status === 401 || error.status === 403)) throw error
    }
  }
  ensureCurrent()
  return { ...result, clientPosition }
}
