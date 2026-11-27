import { Prisma } from '@prisma/client'
import { FinanceNativeEventPageSchema, FinanceNativeEventSchema, FinanceNativeReceiptSchema } from '@nessie/schemas'
import { checkReadCursor, encodeReadCursor, readIdentity, type FinanceNativeReadPoint, type ReadCursor } from './boundary.js'
import { stored, eventJson } from './documents.js'
import { eventWindow, type ReadDb } from './snapshot.js'

export async function readEvents(tx: ReadDb, point: FinanceNativeReadPoint, limit: number, cursor: ReadCursor | null) {
  const identity = readIdentity({ point, kind: 'events', limit, order: 'sequence_ascending' })
  checkReadCursor(cursor, point, identity, 'event')
  const rows = await tx.$queryRaw<Array<{ value: unknown }>>(Prisma.sql`
    SELECT ${eventJson()} AS value FROM finance_native_events e WHERE ${eventWindow(point)}
    ${cursor ? Prisma.sql`AND e.sequence > ${BigInt(cursor.after)}` : Prisma.empty}
    ORDER BY e.sequence LIMIT ${limit + 1}`)
  const more = rows.length > limit
  const events = rows.slice(0, limit).map(row => stored(FinanceNativeEventSchema, row.value))
  const after = more ? events.at(-1)?.sequence ?? null : null
  return { page: stored(FinanceNativeEventPageSchema, { ledgerId: point.ledgerId, events,
    throughSequence: point.throughSequence, nextAfterSequence: after, coverage: more ? 'page' : 'exhausted' }),
  snapshot: point, nextCursor: after ? encodeReadCursor(point, identity, after) : null }
}
export async function readReceipt(tx: ReadDb, point: FinanceNativeReadPoint,
  selector: { key: string } | { operationId: string }) {
  const where = 'key' in selector ? Prisma.sql`o.key = ${selector.key}::uuid`
    : Prisma.sql`o.id = ${selector.operationId}::uuid`
  const rows = await tx.$queryRaw<Array<{ value: unknown }>>(Prisma.sql`
    SELECT jsonb_build_object('id',o.id,'ledgerId',o.ledger_id,'key',o.key,'contractVersion',o.contract_version,
      'action',o.action,'inputHash',o.input_hash,'resultId',o.result_id,'actor',jsonb_build_object(
        'humanSubject',o.human_subject,'agentId',o.agent_id),'outcome','committed',
      'sequence',e.sequence::text,'knownAt',to_char(e.known_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'effectiveAt',to_char(e.effective_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS value
    FROM finance_native_operations o JOIN finance_native_events e
      ON e.ledger_id=o.ledger_id AND e.operation_id=o.id
    WHERE ${eventWindow(point)} AND ${where} LIMIT 1`)
  const row = rows[0]
  return { receipt: row ? stored(FinanceNativeReceiptSchema, row.value) : null, snapshot: point,
    absence: row ? null : 'no_committed_receipt_in_snapshot' as const }
}
