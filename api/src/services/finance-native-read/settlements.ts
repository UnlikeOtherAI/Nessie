import { Prisma } from '@prisma/client'
import { FinanceNativeAllocationSchema, FinanceNativeAllocationReversalSchema, FinanceNativeEventSchema,
  FinanceNativeRefundSchema, FinanceNativeSettlementSchema, FinanceMoneySchema,
  type FinanceNativeAllocationSource, type FinanceNativeAllocation, type FinanceNativeAllocationReversal,
  type FinanceNativeRefund, type FinanceMoney } from '@nessie/schemas'
import { normalizeFinanceMoney } from '../finance-money/index.js'
import { eventWindow, type ReadDb } from './snapshot.js'
import { eventJson, stored, type Recorded } from './documents.js'
import { refuseRead, type FinanceNativeReadPoint } from './boundary.js'

const MAX = 10000
export function boundedHistory<T>(rows: T[]): T[] {
  if (rows.length > MAX) return refuseRead('limit_exceeded')
  return rows
}
/** Decimal(21,3) pads all currencies. Remove only zero padding before the shared money validator. */
export function storedMoney(currency: string, amount: string): FinanceMoney {
  if (!/^(0|[1-9][0-9]*)(\.[0-9]{1,3})?$(?![\s\S])/.test(amount)) return refuseRead('invalid_history')
  const canonical = amount.includes('.') ? amount.replace(/0+$/, '').replace(/\.$/, '') : amount
  return normalizeFinanceMoney(stored(FinanceMoneySchema, { currency, amount: canonical }))
}
export const sourceWhere = (source: FinanceNativeAllocationSource, alias: 'a' | 'r' = 'a'): Prisma.Sql => {
  const table = Prisma.raw(alias)
  return source.kind === 'credit' ? Prisma.sql`${table}.credit_id = ${source.creditId}::uuid`
    : Prisma.sql`${table}.settlement_id = ${source.settlementId}::uuid`
}
const allocationSource = (row: { settlementId: string | null; creditId: string | null })
  : FinanceNativeAllocationSource => {
  if (row.settlementId && !row.creditId) return { kind: 'settlement', settlementId: row.settlementId }
  if (row.creditId && !row.settlementId) return { kind: 'credit', creditId: row.creditId }
  return refuseRead('invalid_history')
}
export type RecordedAllocation = Recorded<FinanceNativeAllocation> & {
  reversal: Recorded<FinanceNativeAllocationReversal> | null }
export async function loadAllocations(tx: ReadDb, point: FinanceNativeReadPoint,
  selector: { invoiceIds: string[] } | { source: FinanceNativeAllocationSource }
    | { sources: FinanceNativeAllocationSource[] }): Promise<RecordedAllocation[]> {
  if ('invoiceIds' in selector && selector.invoiceIds.length === 0) return []
  if ('sources' in selector && selector.sources.length === 0) return []
  let selected: Prisma.Sql
  if ('source' in selector) {
    selected = sourceWhere(selector.source)
  } else if ('invoiceIds' in selector) {
    selected = Prisma.sql`a.invoice_id IN (${Prisma.join(selector.invoiceIds.map(id => Prisma.sql`${id}::uuid`))})`
  } else {
    const creditIds = selector.sources.filter(s => s.kind === 'credit').map(s => s.creditId)
    const settlementIds = selector.sources.filter(s => s.kind === 'settlement').map(s => s.settlementId)
    const parts: Prisma.Sql[] = []
    if (creditIds.length) parts.push(Prisma.sql`a.credit_id IN (${Prisma.join(creditIds.map(id => Prisma.sql`${id}::uuid`))})`)
    if (settlementIds.length) parts.push(Prisma.sql`a.settlement_id IN (${Prisma.join(settlementIds.map(id => Prisma.sql`${id}::uuid`))})`)
    selected = Prisma.sql`(${Prisma.join(parts, ' OR ')})`
  }
  const rows = boundedHistory(await tx.$queryRaw<Array<{ id: string; ledgerId: string; settlementId: string | null;
    creditId: string | null; invoiceId: string; currency: string; amount: string; disputedAmount: string | null;
    effectiveDate: string; operationId: string; event: unknown; reversal: { value: unknown; event: unknown } | null;
  }>>(Prisma.sql`SELECT a.id,a.ledger_id AS "ledgerId",a.settlement_id AS "settlementId",a.credit_id AS "creditId",
    a.invoice_id AS "invoiceId",a.currency,a.amount::text,a.disputed_amount::text AS "disputedAmount",
    to_char(a.effective_date,'YYYY-MM-DD') AS "effectiveDate",a.operation_id AS "operationId",
    ${eventJson()} AS event,(SELECT jsonb_build_object('value',jsonb_build_object('id',r.id,
      'allocationId',r.allocation_id,'reason',r.reason,'effectiveDate',to_char(r.effective_date,'YYYY-MM-DD'),
      'operationId',r.operation_id),'event',${eventJson('re')})
      FROM finance_native_allocation_reversals r JOIN finance_native_events re
      ON re.ledger_id=r.ledger_id AND re.operation_id=r.operation_id
      WHERE r.ledger_id=a.ledger_id AND r.allocation_id=a.id AND ${eventWindow(point, 're')}) AS reversal
    FROM finance_native_allocations a JOIN finance_native_events e
    ON e.ledger_id=a.ledger_id AND e.operation_id=a.operation_id
    WHERE ${eventWindow(point)} AND ${selected} ORDER BY e.sequence LIMIT 10001`))
  return rows.map(row => {
    const event = stored(FinanceNativeEventSchema, row.event)
    const reversal = row.reversal ? { value: stored(FinanceNativeAllocationReversalSchema, row.reversal.value),
      event: stored(FinanceNativeEventSchema, row.reversal.event) } : null
    if (reversal && (BigInt(reversal.event.sequence) <= BigInt(event.sequence)
      || reversal.event.knownAt < event.knownAt || reversal.event.effectiveAt < event.effectiveAt))
      return refuseRead('invalid_history')
    return { event, reversal, value: stored(FinanceNativeAllocationSchema, { id: row.id, ledgerId: row.ledgerId,
      source: allocationSource(row), invoiceId: row.invoiceId, money: storedMoney(row.currency, row.amount),
      disputedAmount: row.disputedAmount === null ? null : storedMoney(row.currency, row.disputedAmount),
      effectiveDate: row.effectiveDate, operationId: row.operationId }) }
  })
}
export async function loadRefunds(tx: ReadDb, point: FinanceNativeReadPoint,
  source: FinanceNativeAllocationSource): Promise<Recorded<FinanceNativeRefund>[]> {
  const rows = boundedHistory(await tx.$queryRaw<Array<{ id: string; currency: string; amount: string;
    refundedDate: string; evidence: unknown; operationId: string; event: unknown }>>(Prisma.sql`
    SELECT r.id,r.currency,r.amount::text,to_char(r.refunded_date,'YYYY-MM-DD') AS "refundedDate",
      r.evidence,r.operation_id AS "operationId",${eventJson()} AS event
    FROM finance_native_refunds r JOIN finance_native_events e
      ON e.ledger_id=r.ledger_id AND e.operation_id=r.operation_id
    WHERE ${eventWindow(point)} AND ${sourceWhere(source, 'r')} ORDER BY e.sequence LIMIT 10001`))
  return rows.map(row => ({ event: stored(FinanceNativeEventSchema, row.event), value: stored(FinanceNativeRefundSchema,
    { id: row.id, ledgerId: point.ledgerId, source, money: storedMoney(row.currency, row.amount),
      refundedDate: row.refundedDate, evidence: row.evidence, operationId: row.operationId }) }))
}
export async function loadRefundsBySources(tx: ReadDb, point: FinanceNativeReadPoint,
  sources: FinanceNativeAllocationSource[]): Promise<Recorded<FinanceNativeRefund>[]> {
  if (sources.length === 0) return []
  const creditIds = sources.filter(s => s.kind === 'credit').map(s => s.creditId)
  const settlementIds = sources.filter(s => s.kind === 'settlement').map(s => s.settlementId)
  const parts: Prisma.Sql[] = []
  if (creditIds.length) parts.push(Prisma.sql`r.credit_id IN (${Prisma.join(creditIds.map(id => Prisma.sql`${id}::uuid`))})`)
  if (settlementIds.length) parts.push(Prisma.sql`r.settlement_id IN (${Prisma.join(settlementIds.map(id => Prisma.sql`${id}::uuid`))})`)
  const rows = boundedHistory(await tx.$queryRaw<Array<{ id: string; settlementId: string | null;
    creditId: string | null; currency: string; amount: string; refundedDate: string; evidence: unknown;
    operationId: string; event: unknown }>>(Prisma.sql`
    SELECT r.id,r.settlement_id AS "settlementId",r.credit_id AS "creditId",r.currency,r.amount::text,
      to_char(r.refunded_date,'YYYY-MM-DD') AS "refundedDate",r.evidence,r.operation_id AS "operationId",
      ${eventJson()} AS event
    FROM finance_native_refunds r JOIN finance_native_events e
      ON e.ledger_id=r.ledger_id AND e.operation_id=r.operation_id
    WHERE ${eventWindow(point)} AND (${Prisma.join(parts, ' OR ')}) ORDER BY e.sequence LIMIT 10001`))
  return rows.map(row => ({ event: stored(FinanceNativeEventSchema, row.event), value: stored(FinanceNativeRefundSchema,
    { id: row.id, ledgerId: point.ledgerId, source: allocationSource(row),
      money: storedMoney(row.currency, row.amount), refundedDate: row.refundedDate, evidence: row.evidence,
      operationId: row.operationId }) }))
}
export async function loadSettlementsByIds(tx: ReadDb, point: FinanceNativeReadPoint, ids: string[]) {
  if (ids.length === 0) return []
  const rows = await tx.$queryRaw<Array<{ value: Record<string, unknown>; currency: string;
    amount: string; event: unknown }>>(Prisma.sql`SELECT jsonb_build_object('id',s.id,
    'authority',jsonb_build_object('issuer',v.configuration->'reference','ledger',jsonb_build_object('kind','native',
      'organizationId',${point.organizationId}::text,'teamId',${point.teamId}::text,'ledgerId',s.ledger_id)),
    'economicDebtor',s.economic_debtor,'payer',s.payer,'receivedDate',to_char(s.received_date,'YYYY-MM-DD'),
    'evidence',s.evidence,'operationId',s.operation_id) AS value,s.currency,s.amount::text,${eventJson()} AS event
    FROM finance_native_settlements s JOIN finance_native_events e
      ON e.ledger_id=s.ledger_id AND e.operation_id=s.operation_id
    JOIN finance_native_issuer_versions v ON v.ledger_id=s.ledger_id AND v.issuer_id=s.issuer_id AND v.version=s.issuer_version
    WHERE ${eventWindow(point)} AND s.id IN (${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))})`)
  return rows.map(row => ({
    value: stored(FinanceNativeSettlementSchema, { ...row.value, money: storedMoney(row.currency, row.amount) }),
    event: stored(FinanceNativeEventSchema, row.event),
  }))
}
export async function loadSettlement(tx: ReadDb, point: FinanceNativeReadPoint, id: string) {
  const row = (await loadSettlementsByIds(tx, point, [id]))[0]
  if (!row) return refuseRead('not_found')
  return row
}
