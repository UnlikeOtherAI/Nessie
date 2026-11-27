import { z } from 'zod'
import { FinanceClientRefSchema, FinanceClientRoleSchema } from './finance-clients.js'
import { FinanceDraftEvidenceSourceSchema } from './finance-draft-evidence.js'
import { FinanceNativeHashSchema, FinanceNativeIdSchema, FinanceNativeEventSchema,
  FinanceNativeReceiptSchema, FinanceNativePositiveMoneySchema, FinanceNativeNonnegativeMoneySchema,
  FinanceNativeDateSchema, FinanceNativeTextSchema } from './finance-native-ledger.js'
import { APPROVAL_ACTIONS } from './approval-records.js'
import { FinanceNativeSettlementRecordSchema, FinanceNativeSettlementSchema, FinanceNativeSourceCapacitySchema,
  FinanceNativeSettlementEvidenceSchema } from './finance-native-ledger-settlements.js'
import { FinanceNativeInvoiceBalanceSchema } from './finance-native-ledger-documents.js'
import { FinanceNativeReadSnapshotSchema, FinanceNativeReadPointSchema } from './finance-native-read.js'

/** Reviewed revisions are evidence comparisons, never authority or a CRM profile copy. */
export const FinanceNativeSettlementPartyReviewSchema = z.object({ reference: FinanceClientRefSchema,
  role: FinanceClientRoleSchema, authorityVersion: z.string().min(1).max(200),
  catalogSchemaVersion: z.string().min(1).max(200), schemaVersion: z.string().min(1).max(200),
  recordVersion: z.string().max(200).nullable(),
}).strict()
export const FinanceNativeSettlementReviewSchema = z.object({
  debtor: FinanceNativeSettlementPartyReviewSchema, payer: FinanceNativeSettlementPartyReviewSchema.nullable(),
  attachment: z.object({ attachmentId: FinanceNativeIdSchema, source: FinanceDraftEvidenceSourceSchema,
    metadataHash: FinanceNativeHashSchema }).strict().nullable(),
}).strict()
export const FinanceNativeSettlementCommitSchema = FinanceNativeSettlementRecordSchema.innerType().extend({
  reviewed: FinanceNativeSettlementReviewSchema,
}).strict().superRefine((value, context) => {
  const { reviewed, ...record } = value
  const original = FinanceNativeSettlementRecordSchema.safeParse(record)
  if (!original.success) for (const issue of original.error.issues) context.addIssue(issue)
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  // Explicit fields avoid object insertion order becoming reference identity.
  const ref = (v: z.infer<typeof FinanceClientRefSchema>) => [v.organizationId, v.teamId, v.provider,
    v.authorityBindingId, v.nativeObjectId, v.nativeRecordId]
  if (!same(ref(value.debtor), ref(reviewed.debtor.reference))
    || !same(value.payer.reference ? ref(value.payer.reference) : null,
      reviewed.payer ? ref(reviewed.payer.reference) : null)
    || value.evidence.attachmentId !== (reviewed.attachment?.attachmentId ?? null))
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Reviewed settlement sources do not match intent' })
})
export type FinanceNativeSettlementCommit = z.infer<typeof FinanceNativeSettlementCommitSchema>
export type FinanceNativeSettlementReview = z.infer<typeof FinanceNativeSettlementReviewSchema>
export const FinanceNativeSettlementProposalReviewSchema = FinanceNativeSettlementCommitSchema.innerType().pick({
  ledgerId: true, settlementId: true, issuer: true, debtor: true, payer: true, money: true, receivedDate: true,
  evidence: true, reviewed: true,
}).extend({ issuerConfigurationHash: FinanceNativeHashSchema }).strict()
const ProposalBase = z.object({ id: FinanceNativeIdSchema, key: FinanceNativeIdSchema,
  organizationId: FinanceNativeIdSchema, teamId: FinanceNativeIdSchema, approverId: FinanceNativeIdSchema,
  status: z.enum(['pending', 'completed', 'declined', 'cancelled', 'expired']), expiresAt: z.string().datetime(),
  intentHash: FinanceNativeHashSchema, receipt: FinanceNativeReceiptSchema.nullable(),
}).strict()

export const FinanceNativeSettlementProposalSchema = ProposalBase.extend({
  operation: z.literal(APPROVAL_ACTIONS.financeNativeRecordSettlement),
  review: FinanceNativeSettlementProposalReviewSchema,
}).strict().superRefine((value, ctx) => {
  const { receipt, key, review, status } = value
  if ((status === 'completed') !== Boolean(receipt) || receipt && (receipt.action !== 'settlement.record'
    || receipt.key !== key || receipt.ledgerId !== review.ledgerId || receipt.resultId !== review.settlementId))
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['receipt'], message: 'Settlement receipt does not match proposal' })
})
export type FinanceNativeSettlementProposal = z.infer<typeof FinanceNativeSettlementProposalSchema>

const ApplicationReview = z.object({
  ledgerId: FinanceNativeIdSchema, resultId: FinanceNativeIdSchema, debtor: FinanceClientRefSchema,
  capacity: FinanceNativeSourceCapacitySchema, sourceLabel: FinanceNativeTextSchema,
  money: FinanceNativePositiveMoneySchema, date: FinanceNativeDateSchema,
}).strict()
const Invoice = z.object({ number: FinanceNativeTextSchema, balance: FinanceNativeInvoiceBalanceSchema }).strict()
export const FinanceNativeAllocationProposalReviewSchema = ApplicationReview.extend({
  action: z.literal('allocation.create'), invoice: Invoice,
  disputedAmount: FinanceNativeNonnegativeMoneySchema.nullable(),
}).strict()
export const FinanceNativeReversalProposalReviewSchema = ApplicationReview.extend({
  action: z.literal('allocation.reverse'), invoice: Invoice,
  allocationId: FinanceNativeIdSchema, reason: FinanceNativeTextSchema,
}).strict()
export const FinanceNativeRefundProposalReviewSchema = ApplicationReview.extend({
  action: z.literal('refund.record'), evidence: FinanceNativeSettlementEvidenceSchema,
}).strict()

export const FINANCE_NATIVE_APPLICATION_APPROVAL_ACTIONS = {
  'allocation.create': APPROVAL_ACTIONS.financeNativeAllocate,
  'allocation.reverse': APPROVAL_ACTIONS.financeNativeReverseAllocation,
  'refund.record': APPROVAL_ACTIONS.financeNativeRecordRefund,
} as const

export const FinanceNativeApplicationProposalSchema = ProposalBase.extend({
  operation: z.enum([APPROVAL_ACTIONS.financeNativeAllocate, APPROVAL_ACTIONS.financeNativeReverseAllocation,
    APPROVAL_ACTIONS.financeNativeRecordRefund]),
  review: z.discriminatedUnion('action', [FinanceNativeAllocationProposalReviewSchema,
    FinanceNativeReversalProposalReviewSchema, FinanceNativeRefundProposalReviewSchema]),
}).strict().superRefine(({ receipt, key, operation, review, status }, ctx) => {
  if (operation !== FINANCE_NATIVE_APPLICATION_APPROVAL_ACTIONS[review.action]
    || (status === 'completed') !== Boolean(receipt)
    || receipt && (receipt.action !== review.action || receipt.key !== key || receipt.ledgerId !== review.ledgerId
      || receipt.resultId !== review.resultId))
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Ledger receipt does not match the reviewed application' })
})
export type FinanceNativeApplicationProposal = z.infer<typeof FinanceNativeApplicationProposalSchema>

export const FinanceNativeSettlementInventoryQuerySchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  filter: z.object({ basis: z.literal('economic_debtor'), client: FinanceClientRefSchema }).strict().nullable().default(null),
  limit: z.number().int().min(1).max(100).default(25), cursor: z.string().min(1).max(4096).optional(),
}).strict()
export const FinanceNativeSettlementDetailQuerySchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  settlementId: FinanceNativeIdSchema }).strict()
export type FinanceNativeSettlementInventoryQuery = z.input<typeof FinanceNativeSettlementInventoryQuerySchema>
export type FinanceNativeSettlementDetailQuery = z.input<typeof FinanceNativeSettlementDetailQuerySchema>

const RecordedSettlement = z.object({ value: FinanceNativeSettlementSchema, event: FinanceNativeEventSchema }).strict()
const Coverage = z.object({ basis: z.literal('native_recorded_only'), point: FinanceNativeReadPointSchema,
  settlements: z.literal('complete'), externalBooks: z.literal('not_assessed') }).strict()
export const FinanceNativeSettlementInventorySchema = z.object({ settlements: z.array(RecordedSettlement).max(100),
  snapshot: FinanceNativeReadPointSchema, sourceIdentity: z.string().regex(/^[a-f0-9]{64}$/),
  filter: FinanceNativeSettlementInventoryQuerySchema.shape.filter.removeDefault(),
  pageCoverage: z.enum(['page', 'exhausted']), nextCursor: z.string().min(1).max(4096).nullable(),
  coverage: Coverage, evidenceMeaning: z.literal('recorded_observation'), bankExecution: z.literal('not_performed'),
}).strict()
export const FinanceNativeSettlementDetailSchema = z.object({ settlement: RecordedSettlement,
  snapshot: FinanceNativeReadPointSchema, coverage: Coverage,
  evidenceMeaning: z.literal('recorded_observation'), bankExecution: z.literal('not_performed') }).strict()
