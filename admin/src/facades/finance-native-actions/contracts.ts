import { z } from 'zod'
import { FinanceDraftRecordSchema, FinanceDraftContentSchema, FinanceIssuerReferenceSchema, FinanceClientRefSchema,
  FinanceNativeCalculationSchema, FinanceNativeDocumentSchema, FinanceTaxComponentAmountSchema,
  FinanceNonnegativeAmountSchema,
  FinanceNativeHashSchema, FinanceNativeIdSchema, FinanceNativeSequenceSchema, FinanceNativeSeriesSchema,
  FinanceNativeMutationResultSchema, type FinanceNativeMutationResult } from '@nessie/schemas'
import { FinanceNativeInvoiceCommitSchema, FinanceNativeCreditCommitSchema,
  FinanceNativeIssuerStateSchema, FinanceNativeRecoveredOperationSchema,
  type FinanceNativeInvoiceCommit, type FinanceNativeCreditCommit } from '@nessie/schemas/finance-native-operations'
import { FinanceNativeRuleDateSchema } from '@nessie/schemas/finance-native-rules'

export type NativeActionKind = 'invoice' | 'credit'
export const NativeActionCommandSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('invoice'), command: FinanceNativeInvoiceCommitSchema }).strict(),
  z.object({ kind: z.literal('credit'), command: FinanceNativeCreditCommitSchema }).strict(),
])
export type NativeActionCommand = z.infer<typeof NativeActionCommandSchema>
const common = { ledgerId: FinanceNativeIdSchema, issuer: FinanceNativeIssuerStateSchema,
  series: z.array(FinanceNativeSeriesSchema).max(100) }
export const NativeActionContextSchema = z.discriminatedUnion('kind', [
  z.object({ ...common, kind: z.literal('invoice'), draft: FinanceDraftRecordSchema,
    draftHash: FinanceNativeHashSchema }).strict(),
  z.object({ ...common, kind: z.literal('credit'), original: FinanceNativeDocumentSchema,
    correctionSequence: z.union([z.literal('0'), FinanceNativeSequenceSchema]),
    remainingLines: z.array(z.object({ lineId: z.string().min(1).max(100),
      netAmount: FinanceNonnegativeAmountSchema }).strict()).max(1000),
  }).strict(),
])
export type NativeActionContext = z.infer<typeof NativeActionContextSchema>
/** Exact browser DTO for owner 01's reviewed_saved_intent result at d47e5ba1803c813cf3dac590053641418190b5f4.
 * It has no accepted country result and does not establish an issue event. */
export const NativeInvoiceSourcePreparationSchema = z.object({ kind: z.literal('reviewed_saved_intent'),
  command: FinanceNativeInvoiceCommitSchema, inputHash: FinanceNativeHashSchema,
  draft: FinanceDraftContentSchema, calculation: FinanceNativeCalculationSchema,
  issuer: FinanceNativeIssuerStateSchema, series: FinanceNativeSeriesSchema,
  countryEvaluation: z.literal('requires_native_operation'), issueReadiness: z.literal('unavailable'),
  customerAvailability: z.literal('not_evidenced'),
  blockers: z.tuple([z.literal('actual_correction_service_required'), z.literal('legal_lifecycle_admission_required'),
    z.literal('durable_retention_admission_required'), z.literal('source_commit_fence_required'),
    z.literal('policy_commit_fence_required'), z.literal('protected_artifact_admission_required')]),
}).strict()
/** Exact read-only source shape from owner 02 at 74d0422e4cd6a28b882e10fef9e5fe492a9c206b. */
export const NativeCreditOriginalReviewSchema = z.object({ ledgerId: FinanceNativeIdSchema,
  originalInvoice: z.object({ id: FinanceNativeIdSchema, number: z.string().min(1),
    issueDate: FinanceNativeRuleDateSchema,
    issuer: FinanceIssuerReferenceSchema, economicDebtor: FinanceClientRefSchema,
    content: FinanceDraftContentSchema, calculation: FinanceNativeCalculationSchema,
    minimumRetainThrough: FinanceNativeRuleDateSchema, legalHold: z.boolean() }).strict(),
  expectedCorrectionSequence: z.union([z.literal('0'), FinanceNativeSequenceSchema]),
  priorCredits: z.array(z.object({ lineId: z.string().min(1).max(100), netAmount: FinanceNonnegativeAmountSchema,
    taxComponents: z.array(FinanceTaxComponentAmountSchema).max(10) }).strict()).min(1).max(1000),
  capacityBasis: z.literal('cumulative_issued_components'), customerAvailability: z.literal('not_asserted'),
  issueReadiness: z.literal('unavailable'),
}).strict()
/** Adapter envelopes retain the exact service result. No country evaluation or legal admission is manufactured. */
export const NativeActionReviewSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('invoice'), command: FinanceNativeInvoiceCommitSchema,
    inputHash: FinanceNativeHashSchema, preparationHash: FinanceNativeHashSchema.optional(),
    calculation: FinanceNativeCalculationSchema,
    preparation: NativeInvoiceSourcePreparationSchema, issueReadiness: z.literal('unavailable') }).strict(),
  z.object({ kind: z.literal('credit'), command: FinanceNativeCreditCommitSchema,
    inputHash: FinanceNativeHashSchema, preparationHash: FinanceNativeHashSchema.optional(), calculation: z.null(),
    originalReview: NativeCreditOriginalReviewSchema,
    issueReadiness: z.literal('unavailable') }).strict(),
]).superRefine((review, ctx) => {
  const fail = () => ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Review/source commitment mismatch' })
  if (review.kind === 'invoice') {
    const source = review.preparation
    if (JSON.stringify(source.command) !== JSON.stringify(review.command) || source.inputHash !== review.inputHash
      || JSON.stringify(source.calculation) !== JSON.stringify(review.calculation)
      || source.series.id !== review.command.seriesId
      || JSON.stringify(source.issuer.configuration.reference) !== JSON.stringify(review.command.issuer)) fail()
  } else if (review.originalReview.ledgerId !== review.command.ledgerId
    || review.originalReview.originalInvoice.id !== review.command.originalInvoiceId
    || review.originalReview.expectedCorrectionSequence !== review.command.expectedCorrectionSequence
    || review.originalReview.originalInvoice.issuer.issuerId !== review.command.issuer.issuerId) fail()
})
export type NativeActionReview = z.infer<typeof NativeActionReviewSchema>
export const NativeActionAttemptSchema = z.object({ reviewed: NativeActionReviewSchema,
  receipt: FinanceNativeMutationResultSchema.shape.receipt.nullable() }).strict()
export type NativeActionAttempt = z.infer<typeof NativeActionAttemptSchema>

/** Required adapter seam, not a second API or a browser authority carrier.
 * Owner 14 maps canonical service reviews/recovery to these validated read models.
 * Effect ports are supplied only after real capability discovery admits the action.
 * No default implementation, path guessing, grant, or mock is provided here. */
export interface FinanceNativeActionGateway {
  load(kind: NativeActionKind, ledgerId: string, targetId: string): Promise<unknown>
  review(input: NativeActionCommand): Promise<unknown>
  recover(query: { ledgerId: string; key: string; action: 'invoice.issue' | 'credit.issue' | 'invoice.prepare' | 'credit.prepare' }): Promise<unknown>
  prepareInvoice?: (input: FinanceNativeInvoiceCommit) => Promise<FinanceNativeMutationResult>
  prepareCredit?: (input: FinanceNativeCreditCommit) => Promise<FinanceNativeMutationResult>
  issueInvoice?: (input: FinanceNativeInvoiceCommit) => Promise<FinanceNativeMutationResult>
  issueCredit?: (input: FinanceNativeCreditCommit) => Promise<FinanceNativeMutationResult>
}
export const parseNativeRecovery = (value: unknown) => FinanceNativeRecoveredOperationSchema.parse(value)
export const parseNativeMutation = (value: unknown) => FinanceNativeMutationResultSchema.parse(value)
