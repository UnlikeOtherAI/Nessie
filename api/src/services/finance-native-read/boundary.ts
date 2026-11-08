import { createHash } from 'node:crypto'
import { z } from 'zod'
import { FinanceClientRefSchema, FinanceNativeIdSchema, FinanceNativeSequenceSchema } from '@nessie/schemas'
import { FinanceScheduleInstantSchema } from '@nessie/schemas/finance-schedule'

const Sequence = z.union([z.literal('0'), FinanceNativeSequenceSchema])
export const FinanceNativeReadSnapshotSchema = z.object({ ledgerId: FinanceNativeIdSchema,
  throughSequence: Sequence.optional(), knownThrough: FinanceScheduleInstantSchema.optional(),
  effectiveThrough: FinanceScheduleInstantSchema.optional() }).strict()
export const FinanceNativeReadFilterSchema = z.object({
  basis: z.enum(['reviewed_association', 'economic_debtor']), client: FinanceClientRefSchema,
}).strict()
export const FinanceNativeReadDocumentsSchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  kind: z.enum(['invoice', 'credit']), filter: FinanceNativeReadFilterSchema.nullable().default(null),
  limit: z.number().int().min(1).max(100).default(25), cursor: z.string().min(1).max(4096).optional(),
}).strict()
export const FinanceNativeReadEventsSchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  limit: z.number().int().min(1).max(100).default(50), cursor: z.string().min(1).max(4096).optional(),
}).strict()
export const FinanceNativeReadDocumentSchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  kind: z.enum(['invoice', 'credit']), documentId: FinanceNativeIdSchema }).strict()
export const FinanceNativeReadReceiptSchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  key: FinanceNativeIdSchema }).strict()
export const FinanceNativeReadOperationSchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  operationId: FinanceNativeIdSchema }).strict()
export type FinanceNativeReadSnapshot = z.infer<typeof FinanceNativeReadSnapshotSchema>
export type FinanceNativeReadFilter = z.infer<typeof FinanceNativeReadFilterSchema>
export type FinanceNativeReadPoint = Readonly<{ ledgerId: string; organizationId: string; teamId: string;
  throughSequence: string; knownThrough: string; effectiveThrough: string }>
export type FinanceNativeReadFailure = 'invalid_request' | 'invalid_cursor' | 'invalid_boundary' | 'not_found'
  | 'limit_exceeded' | 'invalid_history' | 'storage_unavailable' | 'source_unavailable'
export class FinanceNativeReadError extends Error {
  constructor(readonly code: FinanceNativeReadFailure) {
    super('FINANCE_NATIVE_READ_' + code.toUpperCase()); this.name = 'FinanceNativeReadError'
  }
}
export const refuseRead = (code: FinanceNativeReadFailure): never => { throw new FinanceNativeReadError(code) }
export function parseRead<S extends z.ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value)
  if (!parsed.success) return refuseRead('invalid_request')
  return parsed.data
}
/** A commitment binds source/filter identity; it is never an access token. */
export function readIdentity(value: unknown): string {
  const canonical = (v: unknown): string => {
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']'
    if (v !== null && typeof v === 'object') return '{' + Object.entries(v).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([k, item]) => JSON.stringify(k) + ':' + canonical(item)).join(',') + '}'
    return JSON.stringify(v)
  }
  return createHash('sha256').update(canonical(value)).digest('hex')
}
const Point = z.object({ ledgerId: FinanceNativeIdSchema, organizationId: FinanceNativeIdSchema,
  teamId: FinanceNativeIdSchema, throughSequence: Sequence, knownThrough: FinanceScheduleInstantSchema,
  effectiveThrough: FinanceScheduleInstantSchema }).strict()
const Cursor = z.object({ version: z.literal(1), point: Point, identity: z.string().regex(/^[a-f0-9]{64}$/),
  after: z.string().min(1).max(100) }).strict()
export type ReadCursor = z.infer<typeof Cursor>
export function decodeReadCursor(value: string | undefined): ReadCursor | null {
  if (value === undefined) return null
  try {
    if (!/^[A-Za-z0-9_-]+$(?![\s\S])/.test(value) || value.length > 4096) return refuseRead('invalid_cursor')
    const bytes = Buffer.from(value, 'base64url')
    if (bytes.toString('base64url') !== value) return refuseRead('invalid_cursor')
    const parsed = Cursor.safeParse(JSON.parse(bytes.toString('utf8')))
    if (!parsed.success) return refuseRead('invalid_cursor')
    return parsed.data
  } catch { return refuseRead('invalid_cursor') }
}
export const encodeReadCursor = (point: FinanceNativeReadPoint, identity: string, after: string): string =>
  Buffer.from(JSON.stringify({ version: 1, point, identity, after })).toString('base64url')
export function checkReadCursor(cursor: ReadCursor | null, point: FinanceNativeReadPoint, identity: string,
  kind: 'document' | 'event'): void {
  if (!cursor) return
  const validAfter = kind === 'document' ? FinanceNativeIdSchema.safeParse(cursor.after).success
    : FinanceNativeSequenceSchema.safeParse(cursor.after).success
      && BigInt(cursor.after) <= BigInt(point.throughSequence)
  if (!validAfter || cursor.identity !== identity || readIdentity(cursor.point) !== readIdentity(point))
    refuseRead('invalid_cursor')
}
/** Only persisted native facts are covered. No claim about unrecorded/external books or disputes. */
export const nativeReadCoverage = (point: FinanceNativeReadPoint) => ({ basis: 'native_recorded_only' as const,
  point, externalBooks: 'not_assessed' as const, disputes: 'unavailable' as const,
  principal: 'complete' as const, payments: 'complete' as const, credits: 'complete' as const,
  associations: 'complete' as const, refunds: 'complete' as const })
