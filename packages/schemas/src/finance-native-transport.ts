import { z } from 'zod'
import { FinanceClientRefSchema } from './finance-clients.js'
import { FinanceNativeIdSchema, FinanceNativeEventSchema,
  FinanceNativeEventPageSchema, FinanceNativeReceiptSchema } from './finance-native-ledger.js'
import { FinanceNativeDocumentSchema, FinanceNativeDocumentPageSchema, FinanceNativeInvoiceBalanceSchema } from './finance-native-ledger-documents.js'
import { FinanceNativeAllocationSchema, FinanceNativeAllocationReversalSchema, FinanceNativeRefundSchema,
  FinanceNativeSettlementSchema, FinanceNativeSourceCapacitySchema,
  FinanceNativeAllocationSourceSchema } from './finance-native-ledger-settlements.js'
import { FinanceNativeAuthoritySchema } from './finance-native-ledger.js'
import { FinanceNativeReadSnapshotSchema, FinanceNativeReadPointSchema,
  FinanceNativeReadFilterSchema } from './finance-native-read.js'
import { FinanceNativeSettlementInventorySchema, FinanceNativeSettlementDetailSchema } from './finance-native-settlement.js'

/** Browser/API-only DTOs. Policy observations never grant an effect or represent legal readiness. */
export const FINANCE_NATIVE_API_BASE = '/api/v1/finance/native' as const
export const FinanceNativeTransportRequirementSchema = z.discriminatedUnion('resourceType', [
  z.object({ resourceType: z.literal('finance_issuer'), action: z.enum(['view', 'admin']) }).strict(),
  z.object({ resourceType: z.literal('finance_invoice'), action: z.enum(['view', 'create', 'assign', 'edit']) }).strict(),
  z.object({ resourceType: z.literal('finance_credit'), action: z.enum(['view', 'create']) }).strict(),
  z.object({ resourceType: z.literal('finance_settlement'), action: z.enum(['view', 'create', 'link', 'revoke']) }).strict(),
  z.object({ resourceType: z.literal('finance_forecast'), action: z.enum(['view', 'create']) }).strict(),
])
export const FinanceNativeTransportContextSchema = z.object({ contractVersion: z.literal(1),
  organizationId: FinanceNativeIdSchema, teamId: FinanceNativeIdSchema,
  ledger: z.object({ id: FinanceNativeIdSchema }).strict().nullable(),
  entity: z.object({
    id: FinanceNativeIdSchema,
    slug: z.string().min(1).max(80),
    bookKey: z.string().min(1).max(64),
    name: z.string().min(1).max(160),
    legalName: z.string().min(1).max(240),
    countryCode: z.string().regex(/^[A-Z]{2}$/),
    currency: z.string().regex(/^[A-Z]{3}$/),
  }).strict().nullable().optional(),
  admittedActions: z.array(FinanceNativeTransportRequirementSchema).max(14),
  // Deliberately independent of admittedActions and of installed source modules.
  effects: z.literal('unavailable'), customerAvailability: z.literal('not_asserted'),
}).strict()
export const FinanceSettlementActionSchema = z.enum(['settlement.record', 'allocation.create', 'allocation.reverse', 'refund.record'])
export const FinanceSettlementCapabilitiesSchema = z.object({
  organizationId: FinanceNativeIdSchema, teamId: FinanceNativeIdSchema, ledgerId: FinanceNativeIdSchema.nullable(),
  actions: z.array(FinanceSettlementActionSchema).max(4),
}).strict()
export const FinanceNativeTransportSnapshotSchema = FinanceNativeReadSnapshotSchema
export const FinanceNativeTransportPointSchema = FinanceNativeReadPointSchema
export const FinanceNativeTransportFilterSchema = FinanceNativeReadFilterSchema
export const FinanceNativeTransportInventoryQuerySchema = z.object({
  snapshot: FinanceNativeTransportSnapshotSchema,
  filter: FinanceNativeTransportFilterSchema.nullable().default(null),
  limit: z.number().int().min(1).max(100).default(25), cursor: z.string().min(1).max(4096).optional(),
}).strict()
export const FinanceNativeTransportEventsQuerySchema = z.object({ snapshot: FinanceNativeTransportSnapshotSchema,
  limit: z.number().int().min(1).max(100).default(50), cursor: z.string().min(1).max(4096).optional() }).strict()
export const FinanceNativeTransportCapacityQuerySchema = z.object({ snapshot: FinanceNativeTransportSnapshotSchema,
  source: FinanceNativeAllocationSourceSchema }).strict()
export const FinanceNativeTransportBalancesQuerySchema = z.object({ snapshot: FinanceNativeTransportSnapshotSchema,
  invoiceIds: z.array(FinanceNativeIdSchema).min(1).max(100) }).strict()
export const FinanceNativeTransportCapacitiesQuerySchema = z.object({ snapshot: FinanceNativeTransportSnapshotSchema,
  sources: z.array(FinanceNativeAllocationSourceSchema).min(1).max(100) }).strict()
export const FinanceNativeTransportCoverageSchema = z.object({ basis: z.literal('native_recorded_only'),
  point: FinanceNativeTransportPointSchema, externalBooks: z.literal('not_assessed'),
  disputes: z.literal('unavailable'), principal: z.literal('complete'), payments: z.literal('complete'),
  credits: z.literal('complete'), associations: z.literal('complete'), refunds: z.literal('complete'),
}).strict()
const Cursor = z.string().min(1).max(4096).nullable()
export const FinanceNativeTransportRecordedDocumentSchema = z.object({ value: FinanceNativeDocumentSchema,
  event: FinanceNativeEventSchema, associationEvent: FinanceNativeEventSchema,
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable() }).strict()
const RecordedSettlement = z.object({ value: FinanceNativeSettlementSchema, event: FinanceNativeEventSchema }).strict()
const RecordedAllocation = z.object({ value: FinanceNativeAllocationSchema, event: FinanceNativeEventSchema,
  reversal: z.object({ value: FinanceNativeAllocationReversalSchema,
    event: FinanceNativeEventSchema }).strict().nullable(),
}).strict()
const RecordedRefund = z.object({ value: FinanceNativeRefundSchema, event: FinanceNativeEventSchema }).strict()
export const FinanceNativeTransportDocumentsSchema = z.object({ page: FinanceNativeDocumentPageSchema,
  snapshot: FinanceNativeTransportPointSchema, sourceIdentity: z.string().regex(/^[a-f0-9]{64}$/),
  filter: FinanceNativeTransportFilterSchema.nullable(), labels: z.literal('historical_document_evidence'),
  coverage: FinanceNativeTransportCoverageSchema, nextCursor: Cursor }).strict()
export const FinanceNativeTransportDocumentSchema = z.object({
  document: FinanceNativeTransportRecordedDocumentSchema,
  coverage: FinanceNativeTransportCoverageSchema, labels: z.literal('historical_document_evidence') }).strict()
export const FinanceNativeTransportEventsSchema = z.object({ page: FinanceNativeEventPageSchema,
  snapshot: FinanceNativeTransportPointSchema, nextCursor: Cursor,
  coverage: FinanceNativeTransportCoverageSchema }).strict()
export const FinanceNativeTransportBalanceSchema = z.object({
  document: FinanceNativeTransportRecordedDocumentSchema,
  balance: FinanceNativeInvoiceBalanceSchema, allocations: z.array(RecordedAllocation),
  coverage: FinanceNativeTransportCoverageSchema }).strict()
export const FinanceNativeTransportBalancesSchema = z.object({
  items: z.array(FinanceNativeTransportBalanceSchema).max(100) }).strict()
export const FinanceNativeTransportCapacitySchema = z.object({
  record: z.union([FinanceNativeTransportRecordedDocumentSchema, RecordedSettlement]),
  capacity: FinanceNativeSourceCapacitySchema, allocations: z.array(RecordedAllocation),
  refunds: z.array(RecordedRefund),
  coverage: FinanceNativeTransportCoverageSchema,
  compatibility: z.object({ authority: FinanceNativeAuthoritySchema, economicDebtor: FinanceClientRefSchema,
    currency: z.string().length(3), basis: z.literal('immutable_economic_anchors') }).strict(),
}).strict()
export const FinanceNativeTransportCapacitiesSchema = z.object({
  items: z.array(FinanceNativeTransportCapacitySchema).max(100) }).strict()
export const FinanceNativeTransportOperationSchema = z.object({ receipt: FinanceNativeReceiptSchema.nullable(),
  snapshot: FinanceNativeTransportPointSchema, absence: z.literal('no_committed_receipt_in_snapshot').nullable() }).strict()
export const FinanceNativeTransportSettlementsSchema = FinanceNativeSettlementInventorySchema
export const FinanceNativeTransportSettlementSchema = FinanceNativeSettlementDetailSchema
export type FinanceNativeTransportRequirement = z.infer<typeof FinanceNativeTransportRequirementSchema>
export type FinanceNativeTransportContext = z.infer<typeof FinanceNativeTransportContextSchema>
export type FinanceNativeTransportInventoryQuery = z.infer<typeof FinanceNativeTransportInventoryQuerySchema>
export type FinanceNativeTransportSnapshot = z.infer<typeof FinanceNativeTransportSnapshotSchema>
export type FinanceNativeTransportDocuments = z.infer<typeof FinanceNativeTransportDocumentsSchema>
export type FinanceNativeTransportDocument = z.infer<typeof FinanceNativeTransportDocumentSchema>
export type FinanceNativeTransportEvents = z.infer<typeof FinanceNativeTransportEventsSchema>
export type FinanceNativeTransportBalance = z.infer<typeof FinanceNativeTransportBalanceSchema>
export type FinanceNativeTransportCapacity = z.infer<typeof FinanceNativeTransportCapacitySchema>
export type FinanceNativeTransportSettlements = z.infer<typeof FinanceNativeTransportSettlementsSchema>
export type FinanceNativeTransportSettlement = z.infer<typeof FinanceNativeTransportSettlementSchema>

// Strict original commands remain canonical; no browser authority, default facts or replacement keys.
export { FinanceNativeIssuerSetupSchema, FinanceNativeIssuerQuerySchema, FinanceNativeIssuerStateSchema,
  FinanceNativeSeriesQuerySchema, FinanceNativeInvoiceCommitSchema, FinanceNativeCreditCommitSchema,
  FinanceNativeRecoveryQuerySchema, FinanceNativeRecoveredOperationSchema } from './finance-native-operations.js'
export { FinanceNativeSeriesCreateSchema, FinanceNativeSeriesSchema, FinanceNativeAssociationRemapSchema,
  FinanceNativeMutationResultSchema } from './finance-native-ledger.js'
export { FinanceNativeSettlementRecordSchema, FinanceNativeAllocationCreateSchema,
  FinanceNativeAllocationReverseSchema, FinanceNativeRefundRecordSchema } from './finance-native-ledger-settlements.js'

export type FinanceNativeTransportEventsQuery = z.infer<typeof FinanceNativeTransportEventsQuerySchema>
export type FinanceNativeTransportCapacityQuery = z.infer<typeof FinanceNativeTransportCapacityQuerySchema>
export type FinanceNativeTransportCoverage = z.infer<typeof FinanceNativeTransportCoverageSchema>
export type FinanceNativeTransportPoint = z.infer<typeof FinanceNativeTransportPointSchema>
export type FinanceNativeTransportFilter = z.infer<typeof FinanceNativeTransportFilterSchema>
export type { FinanceNativeIssuerSetup, FinanceNativeIssuerState, FinanceNativeInvoiceCommit,
  FinanceNativeCreditCommit, FinanceNativeRecoveryQuery, FinanceNativeRecoveredOperation } from './finance-native-operations.js'
export type { FinanceNativeMutationResult, FinanceNativeSeriesCreate,
  FinanceNativeAssociationRemap } from './finance-native-ledger.js'
export type { FinanceNativeSettlementRecord, FinanceNativeAllocationCreate,
  FinanceNativeAllocationReverse, FinanceNativeRefundRecord } from './finance-native-ledger-settlements.js'
export { FinanceAssociationProposalCommandSchema, FinanceAssociationProposalReviewSchema,
  FinanceDebtAdjustmentProposalSchema, FinanceDebtProposalTargetSchema, FinanceDisputeRecordProposalReviewSchema,
  FinanceDisputeResolveProposalReviewSchema, FINANCE_ASSOCIATION_PROPOSAL_ACTIONS,
  type FinanceDebtAdjustmentProposal } from './finance-native-debt-adjustments.js'
