import { z } from 'zod'
import { APPROVAL_ACTIONS } from './approval-records.js'
import { FinanceClientRefSchema } from './finance-clients.js'
import { FinanceNativeDisputeRecordCommandSchema, FinanceNativeDisputeSchema } from './finance-native-disputes.js'
import { FinanceNativeAssociationRemapSchema, FinanceNativeAssociationSchema, FinanceNativeDateSchema,
  FinanceNativeHashSchema, FinanceNativeIdSchema, FinanceNativeNonnegativeMoneySchema,
  FinanceNativeReceiptSchema, FinanceNativeSequenceSchema, FinanceNativeTextSchema } from './finance-native-ledger.js'

export const FinanceAssociationProposalCommandSchema = FinanceNativeAssociationRemapSchema.extend({
  documentKind: z.enum(['invoice', 'credit']),
}).strict()
export const FinanceDebtProposalTargetSchema = z.object({
  ledgerId: FinanceNativeIdSchema, documentId: FinanceNativeIdSchema, documentKind: z.enum(['invoice', 'credit']),
}).strict()
const Document = z.object({ id: FinanceNativeIdSchema, kind: z.enum(['invoice', 'credit']),
  number: FinanceNativeTextSchema, issueDate: FinanceNativeDateSchema, evidenceHash: FinanceNativeHashSchema,
  debtor: FinanceClientRefSchema,
}).strict()
const DisputeReview = FinanceNativeDisputeRecordCommandSchema.pick({
  ledgerId: true, disputeId: true, effectiveDate: true, reason: true, evidence: true,
}).extend({
  document: Document.extend({ kind: z.literal('invoice') }), throughSequence: FinanceNativeSequenceSchema,
  resultingDisputed: FinanceNativeNonnegativeMoneySchema,
}).strict()
export const FinanceDisputeRecordProposalReviewSchema = DisputeReview.extend({
  action: z.literal('dispute.record'), components: FinanceNativeDisputeRecordCommandSchema.shape.components,
}).strict()
export const FinanceDisputeResolveProposalReviewSchema = DisputeReview.extend({
  action: z.literal('dispute.resolve'), resolutionId: FinanceNativeIdSchema, original: FinanceNativeDisputeSchema,
}).strict()
export const FinanceAssociationProposalReviewSchema = z.object({
  action: z.literal('association.remap'), ledgerId: FinanceNativeIdSchema, document: Document,
  previous: FinanceNativeAssociationSchema, target: FinanceClientRefSchema, reason: FinanceNativeTextSchema,
  meaning: z.literal('reviewed_linkage_only'),
}).strict()

export const FINANCE_ASSOCIATION_PROPOSAL_ACTIONS = {
  invoice: APPROVAL_ACTIONS.financeNativeRemapInvoice,
  credit: APPROVAL_ACTIONS.financeNativeRemapCredit,
} as const
const recordAction = APPROVAL_ACTIONS.financeNativeRecordDispute
const resolveAction = APPROVAL_ACTIONS.financeNativeResolveDispute
export const FinanceDebtAdjustmentProposalSchema = z.object({
  id: FinanceNativeIdSchema, key: FinanceNativeIdSchema, organizationId: FinanceNativeIdSchema,
  teamId: FinanceNativeIdSchema, approverId: FinanceNativeIdSchema, intentHash: FinanceNativeHashSchema,
  status: z.enum(['pending', 'completed', 'declined', 'cancelled', 'expired']), expiresAt: z.string().datetime(),
  operation: z.enum([recordAction, resolveAction, FINANCE_ASSOCIATION_PROPOSAL_ACTIONS.invoice,
    FINANCE_ASSOCIATION_PROPOSAL_ACTIONS.credit]),
  receipt: FinanceNativeReceiptSchema.nullable(),
  review: z.discriminatedUnion('action', [FinanceDisputeRecordProposalReviewSchema,
    FinanceDisputeResolveProposalReviewSchema, FinanceAssociationProposalReviewSchema]),
}).strict().superRefine(({ review, organizationId, teamId, operation, key, receipt, status }, ctx) => {
  const mismatch = () => ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Debt adjustment proposal mismatch' })
  const refs = [review.document.debtor]
  const expected = review.action === 'dispute.record' ? recordAction : review.action === 'dispute.resolve' ? resolveAction
    : FINANCE_ASSOCIATION_PROPOSAL_ACTIONS[review.document.kind]
  if (review.action === 'association.remap') {
    refs.push(review.previous.client, review.target)
    if (review.previous.documentId !== review.document.id) mismatch()
  }
  if (review.action === 'dispute.resolve' && (review.original.id !== review.disputeId
    || review.original.invoiceId !== review.document.id || review.original.ledgerId !== review.ledgerId
    || review.original.invoiceEvidenceHash !== review.document.evidenceHash)) mismatch()
  if (operation !== expected || refs.some(ref => ref.organizationId !== organizationId || ref.teamId !== teamId)
    || (status === 'completed') !== Boolean(receipt)
    || receipt && (receipt.action !== review.action || receipt.key !== key || receipt.ledgerId !== review.ledgerId
      || review.action === 'dispute.record' && receipt.resultId !== review.disputeId
      || review.action === 'dispute.resolve' && receipt.resultId !== review.resolutionId)) mismatch()
})
export type FinanceDebtAdjustmentProposal = z.infer<typeof FinanceDebtAdjustmentProposalSchema>
