import { Prisma } from '@prisma/client'
import { FinanceNativeDocumentSchema, FinanceNativeEventSchema, type FinanceNativeDocument,
  type FinanceNativeEvent } from '@nessie/schemas'
import { eventWindow, type ReadDb } from './snapshot.js'
import { refuseRead, type FinanceNativeReadFilter, type FinanceNativeReadPoint } from './boundary.js'

/** Fixed SQL aliases only; never supplied by callers. Timestamps are stored UTC timestamp(3). */
export function eventJson(alias: 'e' | 're' = 'e'): Prisma.Sql {
  const e = Prisma.raw(alias)
  return Prisma.sql`jsonb_build_object('ledgerId',${e}.ledger_id,'sequence',${e}.sequence::text,
    'operationId',${e}.operation_id,'kind',${e}.kind,'entityId',${e}.entity_id,
    'knownAt',to_char(${e}.known_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'effectiveAt',to_char(${e}.effective_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))`
}
export type Recorded<T> = { value: T; event: FinanceNativeEvent }
export type RecordedDocument = Recorded<FinanceNativeDocument> & { associationEvent: FinanceNativeEvent;
  dueDate: string | null }
export function stored<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  value: unknown): T {
  const parsed = schema.safeParse(value)
  return parsed.success ? parsed.data : refuseRead('invalid_history')
}
export function filterScope(point: FinanceNativeReadPoint, filter: FinanceNativeReadFilter | null): void {
  if (filter && (filter.client.organizationId !== point.organizationId || filter.client.teamId !== point.teamId))
    refuseRead('invalid_request')
}
export async function loadDocuments(tx: ReadDb, point: FinanceNativeReadPoint, options: {
  kind: 'invoice' | 'credit'; filter?: FinanceNativeReadFilter | null; after?: string; id?: string; ids?: string[];
  limit: number; issued?: { since: string; until: string };
}): Promise<RecordedDocument[]> {
  if (options.ids && options.ids.length === 0) return []
  filterScope(point, options.filter ?? null)
  const client = options.filter ? JSON.stringify(options.filter.client) : null
  const selected = !options.filter ? Prisma.empty : options.filter.basis === 'economic_debtor'
    ? Prisma.sql`AND d.economic_debtor = ${client}::jsonb` : Prisma.sql`AND a.client = ${client}::jsonb`
  const rows = await tx.$queryRaw<Array<{ value: unknown; event: unknown; associationEvent: unknown;
    dueDate: string | null }>>(Prisma.sql`
    SELECT jsonb_build_object('id',d.id,'kind',d.kind,'authority',jsonb_build_object(
      'issuer',v.configuration->'reference','ledger',jsonb_build_object('kind','native',
        'organizationId',${point.organizationId}::text,'teamId',${point.teamId}::text,'ledgerId',d.ledger_id)),
      'issuerConfiguration',v.configuration,'economicDebtor',d.economic_debtor,'seriesId',d.series_id,
      'seriesNumber',d.series_number::text,'number',d.number,'issueDate',to_char(d.issue_date,'YYYY-MM-DD'),
      'content',d.content,'calculation',d.calculation,'policies',d.policies,'evidenceHash',d.evidence_hash,
      'operationId',f.operation_id,'association',jsonb_build_object('id',a.id,'documentId',d.id,
        'revision',a.revision,'client',a.client,'reason',a.reason,'operationId',a.operation_id))
      || CASE WHEN d.kind='invoice' THEN jsonb_build_object('sourceDraftId',d.source_draft_id,
        'sourceDraftRevision',d.source_draft_revision) ELSE jsonb_build_object('originalInvoiceId',d.original_invoice_id,
        'reason',d.reason) END AS value, ${eventJson()} AS event, a.event AS "associationEvent",
        to_char(d.due_date,'YYYY-MM-DD') AS "dueDate"
    FROM finance_native_documents d
    JOIN finance_native_legal_finalizations f ON f.ledger_id=d.ledger_id AND f.document_id=d.id
      AND f.preparation_operation_id=d.operation_id
    JOIN finance_native_events e ON e.ledger_id=f.ledger_id AND e.operation_id=f.operation_id
      AND e.entity_id=d.id AND e.kind=d.kind||'.issue'
    JOIN finance_native_issuer_versions v ON v.ledger_id=d.ledger_id AND v.issuer_id=d.issuer_id AND v.version=d.issuer_version
    JOIN LATERAL (SELECT a.*, ${eventJson('re')} AS event FROM finance_native_associations a
      JOIN finance_native_events re ON re.ledger_id=a.ledger_id AND re.operation_id=a.operation_id
      WHERE a.ledger_id=d.ledger_id AND a.document_id=d.id AND ${eventWindow(point, 're')}
      ORDER BY a.revision DESC LIMIT 1) a ON true
    WHERE ${eventWindow(point)} AND d.kind=${options.kind} ${selected}
      ${options.issued ? Prisma.sql`AND d.issue_date BETWEEN ${options.issued.since}::date AND ${options.issued.until}::date` : Prisma.empty}
    ${options.after ? Prisma.sql`AND d.id > ${options.after}::uuid` : Prisma.empty}
      ${options.id ? Prisma.sql`AND d.id = ${options.id}::uuid` : Prisma.empty}
      ${options.ids ? Prisma.sql`AND d.id IN (${Prisma.join(options.ids.map(id => Prisma.sql`${id}::uuid`))})` : Prisma.empty}
    ORDER BY d.id LIMIT ${options.limit}`)
  return rows.map(row => ({ value: stored(FinanceNativeDocumentSchema, row.value),
    event: stored(FinanceNativeEventSchema, row.event),
    associationEvent: stored(FinanceNativeEventSchema, row.associationEvent), dueDate: row.dueDate }))
}
export async function loadDocument(tx: ReadDb, point: FinanceNativeReadPoint, kind: 'invoice' | 'credit', id: string) {
  const row = (await loadDocuments(tx, point, { kind, id, limit: 1 }))[0]
  return row ?? refuseRead('not_found')
}
