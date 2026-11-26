import { Prisma } from '@prisma/client'
import { FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import { FINANCE_NATIVE_DISPUTE_LIMITS, FINANCE_NATIVE_DISPUTE_PROTOCOL,
  FinanceNativeDisputeComponentSchema, FinanceNativeDisputeHistoryEntrySchema,
  type FinanceNativeDisputeHistoryEntry } from '@nessie/schemas/finance-native-disputes'
import { FinanceNativeDateSchema, FinanceNativeHashSchema } from '@nessie/schemas'
import { FinanceScheduleInstantSchema } from '@nessie/schemas/finance-schedule'
import type { FinanceNativeReadPoint } from '../finance-native-read/boundary.js'
import { eventWindow, type ReadDb } from '../finance-native-read/snapshot.js'
import { eventJson } from '../finance-native-read/documents.js'
import { loadAllocations, storedMoney } from '../finance-native-read/settlements.js'
import { refuseDispute as refuse } from './errors.js'
import type { FinanceNativeDisputeAllocation, FinanceNativeDisputeInvoice } from './history.js'

const parse = <T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  value: unknown): T => {
  const result = schema.safeParse(value)
  return result.success ? result.data : refuse('invalid_history')
}
/** Installed immutable protocol assertion; callers cannot supply completeness. */
export async function requireFinanceNativeDisputeProtocol(tx: ReadDb): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ version: string; scope: string; origin: string }>>(Prisma.sql`
    SELECT version,scope,origin FROM finance_native_dispute_protocol WHERE singleton=true`)
  if (rows.length !== 1 || rows[0]?.version !== FINANCE_NATIVE_DISPUTE_PROTOCOL
    || rows[0]?.scope !== 'recorded_native_only' || rows[0]?.origin !== 'native_ledger_genesis')
    return refuse('protocol_unavailable')
}
export async function loadFinanceNativeDisputeInvoices(tx: ReadDb, point: FinanceNativeReadPoint,
  invoiceIds: readonly string[]): Promise<FinanceNativeDisputeInvoice[]> {
  if (!invoiceIds.length) return []
  const rows = await tx.$queryRaw<Array<{ id: string; evidenceHash: string; currency: string;
    gross: string; issueDate: string; issueEffectiveAt: string; components: unknown }>>(Prisma.sql`
    SELECT d.id,d.evidence_hash AS "evidenceHash",d.currency,d.gross_amount::text AS gross,
      to_char(e.effective_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "issueEffectiveAt",
      to_char(d.issue_date,'YYYY-MM-DD') AS "issueDate",coalesce((SELECT jsonb_agg(jsonb_build_object(
        'lineId',c.line_id,'kind',c.kind,'componentId',c.component_id,'money',jsonb_build_object(
          'currency',d.currency,'amount',trim_scale(c.amount)::text)) ORDER BY c.line_id,c.kind,c.component_id)
        FROM finance_native_document_components c WHERE c.ledger_id=d.ledger_id AND c.document_id=d.id
          AND c.amount>0),'[]'::jsonb) AS components
    FROM finance_native_documents d JOIN finance_native_legal_finalizations f
      ON f.ledger_id=d.ledger_id AND f.document_id=d.id AND f.preparation_operation_id=d.operation_id
    JOIN finance_native_events e ON e.ledger_id=f.ledger_id AND e.operation_id=f.operation_id
      AND e.entity_id=d.id AND e.kind='invoice.issue'
    WHERE ${eventWindow(point)} AND d.kind='invoice'
      AND d.id IN (${Prisma.join([...invoiceIds].map(id => Prisma.sql`${id}::uuid`))}) ORDER BY d.id`)
  if (rows.length !== invoiceIds.length) return refuse('not_found')
  return rows.map(row => ({ invoiceId: row.id, invoiceEvidenceHash: parse(FinanceNativeHashSchema, row.evidenceHash),
    currency: parse(FinanceCurrencySchema, row.currency), gross: storedMoney(row.currency, row.gross),
    issueDate: parse(FinanceNativeDateSchema, row.issueDate),
    issueEffectiveAt: parse(FinanceScheduleInstantSchema, row.issueEffectiveAt),
    components: parse(FinanceNativeDisputeComponentSchema.array(), row.components) }))
}
/** A missing effect/event is corruption, never evidence for a recorded zero. */
export async function assertFinanceNativeDisputeClosure(tx: ReadDb, point: FinanceNativeReadPoint): Promise<void> {
  const failures = await tx.$queryRaw<Array<{ invalid: boolean }>>(Prisma.sql`
    SELECT EXISTS (SELECT 1 FROM finance_native_events e WHERE ${eventWindow(point)} AND (
      (e.kind='dispute.record' AND NOT EXISTS (SELECT 1 FROM finance_native_disputes d
        WHERE d.ledger_id=e.ledger_id AND d.operation_id=e.operation_id AND d.id=e.entity_id)) OR
      (e.kind='dispute.resolve' AND NOT EXISTS (SELECT 1 FROM finance_native_dispute_resolutions r
        WHERE r.ledger_id=e.ledger_id AND r.operation_id=e.operation_id AND r.id=e.entity_id)))) OR EXISTS (
      SELECT 1 FROM finance_native_disputes d LEFT JOIN finance_native_events e
        ON e.ledger_id=d.ledger_id AND e.operation_id=d.operation_id WHERE d.ledger_id=${point.ledgerId}::uuid
        AND (e.operation_id IS NULL OR e.kind<>'dispute.record' OR e.entity_id<>d.id)) OR EXISTS (
      SELECT 1 FROM finance_native_dispute_resolutions r LEFT JOIN finance_native_events e
        ON e.ledger_id=r.ledger_id AND e.operation_id=r.operation_id WHERE r.ledger_id=${point.ledgerId}::uuid
        AND (e.operation_id IS NULL OR e.kind<>'dispute.resolve' OR e.entity_id<>r.id)) AS invalid`)
  if (failures[0]?.invalid !== false) return refuse('invalid_history')
}
export async function loadFinanceNativeDisputeHistory(tx: ReadDb, point: FinanceNativeReadPoint,
  invoiceIds: readonly string[]): Promise<FinanceNativeDisputeHistoryEntry[]> {
  if (!invoiceIds.length) return []
  const rows = await tx.$queryRaw<Array<{ value: unknown }>>(Prisma.sql`
    SELECT jsonb_build_object('dispute',jsonb_build_object('id',d.id,'ledgerId',d.ledger_id,
      'invoiceId',d.invoice_id,'invoiceEvidenceHash',d.invoice_evidence_hash,'currency',d.currency,
      'effectiveDate',to_char(d.effective_date,'YYYY-MM-DD'),'reason',d.reason,'evidence',d.evidence,
      'operationId',d.operation_id,'components',coalesce((SELECT jsonb_agg(jsonb_build_object('lineId',c.line_id,
        'kind',c.kind,'componentId',c.component_id,'money',jsonb_build_object(
          'currency',d.currency,'amount',trim_scale(c.amount)::text))
        ORDER BY c.line_id,c.kind,c.component_id) FROM finance_native_dispute_components c
        WHERE c.ledger_id=d.ledger_id AND c.dispute_id=d.id),'[]'::jsonb)),
      'recorded',jsonb_build_object('event',${eventJson()},'actor',jsonb_build_object(
        'humanSubject',o.human_subject,'agentId',o.agent_id)),'resolution',r.value) AS value
    FROM finance_native_disputes d JOIN finance_native_operations o
      ON o.ledger_id=d.ledger_id AND o.id=d.operation_id JOIN finance_native_events e
      ON e.ledger_id=d.ledger_id AND e.operation_id=d.operation_id LEFT JOIN LATERAL (
        SELECT jsonb_build_object('value',jsonb_build_object('id',r.id,'ledgerId',r.ledger_id,'invoiceId',r.invoice_id,
          'disputeId',r.dispute_id,'invoiceEvidenceHash',r.invoice_evidence_hash,
          'effectiveDate',to_char(r.effective_date,'YYYY-MM-DD'),'reason',r.reason,'evidence',r.evidence,
          'operationId',r.operation_id),'event',${eventJson('re')},'actor',jsonb_build_object(
          'humanSubject',ro.human_subject,'agentId',ro.agent_id)) AS value
        FROM finance_native_dispute_resolutions r JOIN finance_native_operations ro
          ON ro.ledger_id=r.ledger_id AND ro.id=r.operation_id JOIN finance_native_events re
          ON re.ledger_id=r.ledger_id AND re.operation_id=r.operation_id
        WHERE r.ledger_id=d.ledger_id AND r.dispute_id=d.id AND ${eventWindow(point, 're')}) r ON true
    WHERE ${eventWindow(point)} AND d.invoice_id IN (${Prisma.join([...invoiceIds].map(id => Prisma.sql`${id}::uuid`))})
    ORDER BY e.sequence LIMIT ${FINANCE_NATIVE_DISPUTE_LIMITS.eventsPerPrefix + 1}`)
  if (rows.length > FINANCE_NATIVE_DISPUTE_LIMITS.eventsPerPrefix) return refuse('limit_exceeded')
  return rows.map(row => parse(FinanceNativeDisputeHistoryEntrySchema, row.value))
}
export async function loadFinanceNativeDisputeAllocations(tx: ReadDb, point: FinanceNativeReadPoint,
  invoiceIds: readonly string[]): Promise<Map<string, FinanceNativeDisputeAllocation[]>> {
  const grouped = new Map<string, FinanceNativeDisputeAllocation[]>()
  if (!invoiceIds.length) return grouped
  for (const allocation of await loadAllocations(tx, point, { invoiceIds: [...invoiceIds] })) {
    const values = grouped.get(allocation.value.invoiceId) ?? []
    values.push({ id: allocation.value.id, sequence: allocation.event.sequence,
      effectiveAt: allocation.event.effectiveAt, money: allocation.value.money,
      disputedAmount: allocation.value.disputedAmount, reversal: allocation.reversal ? {
        sequence: allocation.reversal.event.sequence, effectiveAt: allocation.reversal.event.effectiveAt } : null })
    grouped.set(allocation.value.invoiceId, values)
  }
  return grouped
}
