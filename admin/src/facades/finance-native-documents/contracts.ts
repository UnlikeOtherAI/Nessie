import { z } from 'zod'
import { FinanceClientRefSchema, FinanceNativeIdSchema, FinanceNativeSequenceSchema, FinanceNativeDateSchema,
  FinanceNativeDocumentSchema, FinanceNativeDocumentPageSchema, FinanceNativeEventSchema,
  FinanceNativeInvoiceBalanceSchema, FinanceNativeSourceCapacitySchema, FinanceNativeAllocationSchema,
  FinanceNativeAllocationReversalSchema, FinanceNativeRefundSchema, FinanceNativeReceiptSchema,
  FinanceNativeAuthoritySchema, FinanceCurrencySchema } from '@nessie/schemas'
import { FinanceScheduleInstantSchema } from '@nessie/schemas/finance-schedule'

const Sequence = z.union([z.literal('0'), FinanceNativeSequenceSchema])
export const NativeDocumentKindSchema = z.enum(['invoice', 'credit'])
export type NativeDocumentKind = z.infer<typeof NativeDocumentKindSchema>
export const NativeDocumentSnapshotSchema = z.object({ ledgerId: FinanceNativeIdSchema,
  throughSequence: Sequence.optional(), knownThrough: FinanceScheduleInstantSchema.optional(),
  effectiveThrough: FinanceScheduleInstantSchema.optional() }).strict()
export const NativeDocumentPointSchema = NativeDocumentSnapshotSchema.required().extend({
  organizationId: FinanceNativeIdSchema, teamId: FinanceNativeIdSchema }).strict()
export const NativeDocumentFilterSchema = z.object({ basis: z.enum(['reviewed_association', 'economic_debtor']),
  client: FinanceClientRefSchema }).strict()
export type NativeDocumentSnapshot = z.infer<typeof NativeDocumentSnapshotSchema>
export type NativeDocumentPoint = z.infer<typeof NativeDocumentPointSchema>
export type NativeDocumentFilter = z.infer<typeof NativeDocumentFilterSchema>
export const NativeDocumentCoverageSchema = z.object({ basis: z.literal('native_recorded_only'),
  point: NativeDocumentPointSchema, externalBooks: z.literal('not_assessed'), disputes: z.literal('unavailable'),
  principal: z.literal('complete'), payments: z.literal('complete'), credits: z.literal('complete'),
  associations: z.literal('complete'), refunds: z.literal('complete') }).strict()
export const NativeRecordedDocumentSchema = z.object({ value: FinanceNativeDocumentSchema,
  event: FinanceNativeEventSchema, associationEvent: FinanceNativeEventSchema,
  dueDate: FinanceNativeDateSchema.nullable() }).strict()
export const NativeDocumentInventorySchema = z.object({ page: FinanceNativeDocumentPageSchema,
  snapshot: NativeDocumentPointSchema, sourceIdentity: z.string().regex(/^[a-f0-9]{64}$/),
  filter: NativeDocumentFilterSchema.nullable(), labels: z.literal('historical_document_evidence'),
  coverage: NativeDocumentCoverageSchema, nextCursor: z.string().min(1).max(4096).nullable() }).strict()
export const NativeDocumentDetailSchema = z.object({ document: NativeRecordedDocumentSchema,
  coverage: NativeDocumentCoverageSchema, labels: z.literal('historical_document_evidence') }).strict()
const Allocation = z.object({ value: FinanceNativeAllocationSchema, event: FinanceNativeEventSchema,
  reversal: z.object({ value: FinanceNativeAllocationReversalSchema,
    event: FinanceNativeEventSchema }).strict().nullable() }).strict()
export const NativeDocumentBalanceSchema = z.object({ document: NativeRecordedDocumentSchema,
  balance: FinanceNativeInvoiceBalanceSchema, allocations: z.array(Allocation).max(10000),
  coverage: NativeDocumentCoverageSchema }).strict()
export const NativeCreditCapacitySchema = z.object({ record: NativeRecordedDocumentSchema,
  capacity: FinanceNativeSourceCapacitySchema, allocations: z.array(Allocation).max(10000),
  refunds: z.array(z.object({ value: FinanceNativeRefundSchema, event: FinanceNativeEventSchema }).strict()).max(10000),
  coverage: NativeDocumentCoverageSchema, compatibility: z.object({ authority: FinanceNativeAuthoritySchema,
    economicDebtor: FinanceClientRefSchema, currency: FinanceCurrencySchema,
    basis: z.literal('immutable_economic_anchors') }).strict() }).strict()
export const NativeDocumentReceiptSchema = z.object({ receipt: FinanceNativeReceiptSchema.nullable(),
  snapshot: NativeDocumentPointSchema,
  absence: z.literal('no_committed_receipt_in_snapshot').nullable() }).strict()
export type NativeDocumentInventoryRead = z.infer<typeof NativeDocumentInventorySchema>
export type NativeDocumentDetailRead = z.infer<typeof NativeDocumentDetailSchema>
export type NativeDocumentBalanceRead = z.infer<typeof NativeDocumentBalanceSchema>
export type NativeCreditCapacityRead = z.infer<typeof NativeCreditCapacitySchema>
export type NativeDocumentInventoryRequest = { snapshot: NativeDocumentSnapshot; kind: NativeDocumentKind;
  filter: NativeDocumentFilter | null; limit: number; cursor?: string }
export type NativeDocumentRequest = { snapshot: NativeDocumentSnapshot; kind: NativeDocumentKind; documentId: string }
/** Direct counterparts of createFinanceNativeReadService; the authenticated transport owns HTTP serialization. */
export interface FinanceNativeDocumentsReader {
  listDocuments(input: NativeDocumentInventoryRequest): Promise<unknown>
  getDocument(input: NativeDocumentRequest): Promise<unknown>
  getInvoiceBalance(input: { snapshot: NativeDocumentSnapshot; invoiceId: string }): Promise<unknown>
  getSourceCapacity(input: { snapshot: NativeDocumentSnapshot;
    source: { kind: 'credit'; creditId: string } }): Promise<unknown>
  getOperation(input: { snapshot: NativeDocumentSnapshot; operationId: string }): Promise<unknown>
}
/** Only an integrated authenticated artifact adapter may supply these actions; no public URLs. */
export interface FinanceNativeDocumentArtifacts {
  formats?: readonly ('pdf' | 'html')[]
  open(input: NativeDocumentRequest & { evidenceHash: string; format: 'pdf' | 'html' }, isCurrent: () => boolean): Promise<void>
}
