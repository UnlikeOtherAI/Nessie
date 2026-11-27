import { hasSameFinanceEconomicAuthority, type FinanceClientRef, type FinanceCurrency, type FinanceMoney,
  type FinanceNativeAllocationSource, type FinanceNativeDocument } from '@nessie/schemas'
import { FinanceNativeTransportCapacitySchema, FinanceNativeTransportDocumentsSchema,
  FinanceNativeTransportSettlementsSchema } from '@nessie/schemas/finance-native-transport'
import { sameFinanceReference } from '../finance-clients/model'
import type { NativeSummarySnapshot } from './load'
import { sameSummaryFilter, sameSummaryPoint, summaryAmount, summaryUnits,
  type NativeCurrencyBalance, type NativeSummaryPoint } from './model'

type EconomicFilter = { basis: 'economic_debtor'; client: FinanceClientRef }
type InventoryQuery = { snapshot: NativeSummarySnapshot; filter: EconomicFilter; limit: number; cursor?: string }
export type NativeClientPositionTransport = {
  listDocuments: (input: InventoryQuery & { kind: 'invoice' | 'credit' }) => Promise<unknown>
  listSettlements: (input: InventoryQuery) => Promise<unknown>
  getCapacity: (input: { snapshot: NativeSummarySnapshot; source: FinanceNativeAllocationSource }) => Promise<unknown>
}
export type NativeClientPosition = { state: 'complete'; amounts: Partial<Record<FinanceCurrency, string>> }
  | { state: 'unavailable' }

type EconomicRecord = Pick<FinanceNativeDocument, 'id' | 'authority' | 'economicDebtor'>
type EconomicPage<T> = { records: T[]; snapshot: NativeSummaryPoint; coveragePoint: NativeSummaryPoint;
  filter: { basis: 'reviewed_association' | 'economic_debtor'; client: FinanceClientRef } | null;
  sourceIdentity: string; nextCursor: string | null; exhausted: boolean }

async function collectInventory<T extends EconomicRecord>(load: (cursor?: string) => Promise<EconomicPage<T>>,
  point: NativeSummaryPoint, filter: EconomicFilter, ensureCurrent: () => void): Promise<T[]> {
  const records = new Map<string, T>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  let identity: string | undefined
  for (let pageNumber = 0; pageNumber < 10; pageNumber++) {
    ensureCurrent()
    const page = await load(cursor)
    ensureCurrent()
    if (!sameSummaryPoint(page.snapshot, point) || !sameSummaryPoint(page.coveragePoint, point)
      || !sameSummaryFilter(page.filter, filter) || (identity && identity !== page.sourceIdentity))
      throw new Error('Client position inventory boundary mismatch')
    identity = page.sourceIdentity
    for (const record of page.records) {
      const ledger = record.authority.ledger
      if (records.has(record.id) || !sameFinanceReference(record.economicDebtor, filter.client)
        || ledger.kind !== 'native' || ledger.ledgerId !== point.ledgerId
        || ledger.organizationId !== point.organizationId || ledger.teamId !== point.teamId)
        throw new Error('Client position inventory scope mismatch')
      records.set(record.id, record)
    }
    if (page.exhausted && page.nextCursor === null) return [...records.values()]
    if (page.exhausted || !page.nextCursor || page.records.length !== 100 || cursors.has(page.nextCursor))
      throw new Error('Client position inventory cursor mismatch')
    cursor = page.nextCursor
    cursors.add(cursor)
  }
  throw new Error('Client position inventory exceeds 1000 records')
}

export async function readNativeClientPosition(transport: NativeClientPositionTransport,
  point: NativeSummaryPoint, snapshot: NativeSummarySnapshot, client: FinanceClientRef,
  reviewedInvoices: ReadonlyMap<string, FinanceNativeDocument>, balances: readonly NativeCurrencyBalance[],
  ensureCurrent: () => void): Promise<NativeClientPosition> {
  const filter: EconomicFilter = { basis: 'economic_debtor', client }
  const query = (cursor?: string): InventoryQuery => ({ snapshot, filter, limit: 100, ...(cursor ? { cursor } : {}) })
  const documents = (kind: 'invoice' | 'credit') => collectInventory<FinanceNativeDocument>(async cursor => {
    const read = FinanceNativeTransportDocumentsSchema.parse(await transport.listDocuments({ ...query(cursor), kind }))
    const exhausted = read.page.coverage === 'exhausted'
    if (read.page.throughSequence !== point.throughSequence || read.page.documents.some(value => value.kind !== kind)
      || read.page.nextAfterId !== (exhausted ? null : read.page.documents.at(-1)?.id))
      throw new Error('Client position document page mismatch')
    const { snapshot, sourceIdentity, nextCursor, coverage, filter: receivedFilter } = read
    return { records: read.page.documents, snapshot, sourceIdentity, nextCursor, coveragePoint: coverage.point,
      filter: receivedFilter, exhausted }
  }, point, filter, ensureCurrent)

  // The reviewed CRM view may include or exclude remapped debt. Net only the same economic population.
  if ([...reviewedInvoices.values()].some(value => !sameFinanceReference(value.economicDebtor, client)))
    return { state: 'unavailable' }
  const invoices = await documents('invoice')
  if (invoices.length !== reviewedInvoices.size
    || invoices.some(value => reviewedInvoices.get(value.id)?.evidenceHash !== value.evidenceHash))
    return { state: 'unavailable' }

  const [credits, settlements] = await Promise.all([documents('credit'), collectInventory(async cursor => {
    const read = FinanceNativeTransportSettlementsSchema.parse(await transport.listSettlements(query(cursor)))
    return { ...read, records: read.settlements.map(item => item.value), coveragePoint: read.coverage.point,
      exhausted: read.pageCoverage === 'exhausted' }
  }, point, filter, ensureCurrent)])
  const sources: { source: FinanceNativeAllocationSource; record: EconomicRecord; original: FinanceMoney }[] = [
    ...credits.map(record => ({ source: { kind: 'credit' as const, creditId: record.id }, record,
      original: { currency: record.calculation.currency, amount: record.calculation.grossAmount } })),
    ...settlements.map(record => ({ source: { kind: 'settlement' as const, settlementId: record.id },
      record, original: record.money })),
  ]
  const net = new Map(balances.map(({ currency, outstanding }) => [currency, summaryUnits(outstanding, currency)]))
  for (let index = 0; index < sources.length; index += 4) {
    ensureCurrent()
    const amounts = await Promise.all(sources.slice(index, index + 4).map(async ({ source, record, original }) => {
      const read = FinanceNativeTransportCapacitySchema.parse(await transport.getCapacity({ snapshot, source }))
      ensureCurrent()
      const { capacity, compatibility } = read
      const actual = capacity.source
      const currency = original.currency
      const value = read.record.value
      const valueKind = 'kind' in value ? value.kind : 'settlement'
      if (!sameSummaryPoint(read.coverage.point, point) || capacity.throughSequence !== point.throughSequence
        || (actual.kind === 'credit' ? actual.creditId : actual.settlementId) !== record.id || source.kind !== actual.kind
        || value.id !== record.id || valueKind !== source.kind
        || !sameFinanceReference(value.economicDebtor, client)
        || !sameFinanceReference(compatibility.economicDebtor, client)
        || !hasSameFinanceEconomicAuthority(value.authority, record.authority)
        || !hasSameFinanceEconomicAuthority(compatibility.authority, record.authority)
        || capacity.original.currency !== currency || compatibility.currency !== currency
        || summaryUnits(capacity.original.amount, currency) !== summaryUnits(original.amount, currency))
        throw new Error('Client position source capacity mismatch')
      return capacity.available
    }))
    for (const { currency, amount } of amounts) {
      net.set(currency, (net.get(currency) ?? 0n) - summaryUnits(amount, currency))
    }
  }
  return { state: 'complete', amounts: Object.fromEntries(
    [...net].map(([currency, units]) => [currency, summaryAmount(units, currency)])) }
}
