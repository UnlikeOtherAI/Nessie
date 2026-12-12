import { z } from 'zod'
import { FinanceClientRefSchema, FinanceIssuerReferenceSchema, FinanceNativeSettlementSchema,
  FinanceNativeEventSchema, FinanceNativeIdSchema, FinanceNativeActionSchema, FinanceNativeSettlementEvidenceSchema,
  type FinanceNativeSettlementRecord, type FinanceNativeAllocationCreate, type FinanceNativeAllocationReverse,
  type FinanceNativeRefundRecord, type FinanceNativeMutationResult, type FinanceNativeAllocationSource,
  type FinanceClientRef } from '@nessie/schemas'
import { FinanceNativeTransportPointSchema, FinanceNativeTransportSnapshotSchema,
  FinanceNativeTransportCapacitySchema, FinanceNativeTransportBalanceSchema,
  type FinanceNativeTransportDocuments } from '@nessie/schemas/finance-native-transport'
import type { FinanceNativeRecoveredOperation } from '@nessie/schemas/finance-native-operations'
// Parent must move/re-export owner 03's exact browser-safe reviewed schemas here. No raw-record fallback.
import type { FinanceNativeSettlementCommit, FinanceNativeSettlementReview } from '@nessie/schemas/finance-native-settlement'

export { FinanceNativeTransportPointSchema as SettlementPointSchema,
  FinanceNativeTransportCapacitySchema as SettlementSourceReadSchema,
  FinanceNativeTransportBalanceSchema as SettlementInvoiceReadSchema }
export type SettlementPoint = z.infer<typeof FinanceNativeTransportPointSchema>
export type SettlementSnapshot = z.infer<typeof FinanceNativeTransportSnapshotSchema>
export type SettlementSourceRead = z.infer<typeof FinanceNativeTransportCapacitySchema>
export type SettlementInvoiceRead = z.infer<typeof FinanceNativeTransportBalanceSchema>
export const RecordedSettlementSchema = z.object({ value: FinanceNativeSettlementSchema,
  event: FinanceNativeEventSchema }).strict()
export const SettlementFilterSchema = z.object({ basis: z.literal('economic_debtor'), client: FinanceClientRefSchema }).strict()
export type SettlementFilter = z.infer<typeof SettlementFilterSchema>
/** Exact owner-03 reader. Settlement coverage must never be inflated to invoice/payment/refund coverage. */
export const SettlementInventorySchema = z.object({ settlements: z.array(RecordedSettlementSchema).max(100),
  snapshot: FinanceNativeTransportPointSchema, sourceIdentity: z.string().regex(/^[a-f0-9]{64}$/),
  filter: SettlementFilterSchema.nullable(), pageCoverage: z.enum(['page', 'exhausted']),
  nextCursor: z.string().min(1).max(4096).nullable(),
  coverage: z.object({ basis: z.literal('native_recorded_only'), point: FinanceNativeTransportPointSchema,
    settlements: z.literal('complete'), externalBooks: z.literal('not_assessed') }).strict(),
  evidenceMeaning: z.literal('recorded_observation'), bankExecution: z.literal('not_performed'),
}).strict()
export const SettlementDetailSchema = z.object({ settlement: RecordedSettlementSchema,
  snapshot: FinanceNativeTransportPointSchema, coverage: z.object({ basis: z.literal('native_recorded_only'),
    point: FinanceNativeTransportPointSchema, settlements: z.literal('complete'),
    externalBooks: z.literal('not_assessed') }).strict(),
  evidenceMeaning: z.literal('recorded_observation'), bankExecution: z.literal('not_performed') }).strict()
export type SettlementInventory = z.infer<typeof SettlementInventorySchema>
/** Presentation projection from trusted composition, never request-supplied authority.
 * The actual API adapter below always preserves context14's unavailable effects.
 */
export const SettlementContextSchema = z.object({ organizationId: FinanceNativeIdSchema, teamId: FinanceNativeIdSchema,
  ledgerId: FinanceNativeIdSchema, issuer: FinanceIssuerReferenceSchema.nullable(),
  actions: z.array(FinanceNativeActionSchema).max(9), effects: z.enum(['unavailable', 'admitted']) }).strict()
export type SettlementContext = z.infer<typeof SettlementContextSchema>
export type SettlementSelection = { reference: FinanceClientRef; label: string }
export type SettlementEvidenceSelection = {
  evidence: z.infer<typeof FinanceNativeSettlementEvidenceSchema>; label: string
}

/** Parent binds authenticated native transport/factories. Current context effects remain unavailable. */
export interface FinanceNativeSettlementAdapter {
  context(): Promise<unknown>
  listSettlements(query: { snapshot: SettlementSnapshot; filter: SettlementFilter | null;
    cursor?: string; limit: number }): Promise<unknown>
  getSettlement(query: { snapshot: SettlementSnapshot; settlementId: string }): Promise<unknown>
  getSourceCapacity(query: { snapshot: SettlementSnapshot; source: FinanceNativeAllocationSource }): Promise<unknown>
  getInvoiceBalance(query: { snapshot: SettlementSnapshot; invoiceId: string }): Promise<unknown>
  listDocuments(query: { snapshot: SettlementSnapshot; kind: 'invoice' | 'credit';
    filter: SettlementFilter; cursor?: string; limit: number }): Promise<FinanceNativeTransportDocuments>
  reviewFinanceNativeSettlement(input: FinanceNativeSettlementRecord): Promise<FinanceNativeSettlementReview>
  recordFinanceNativeSettlement(input: FinanceNativeSettlementCommit): Promise<FinanceNativeMutationResult>
  allocateFinanceNativeSource(input: FinanceNativeAllocationCreate): Promise<FinanceNativeMutationResult>
  reverseFinanceNativeAllocation(input: FinanceNativeAllocationReverse): Promise<FinanceNativeMutationResult>
  recordFinanceNativeRefund(input: FinanceNativeRefundRecord): Promise<FinanceNativeMutationResult>
  recoverFinanceNativeOperation(input: { ledgerId: string; key: string;
    action: 'settlement.record' | 'allocation.create' | 'allocation.reverse' | 'refund.record' }): Promise<FinanceNativeRecoveredOperation>
}
