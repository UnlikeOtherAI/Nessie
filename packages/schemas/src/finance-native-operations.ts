import { z } from 'zod'
import { FinanceIssuerConfigurationSchema } from './finance-issuer.js'
import { FinanceInvoiceAppearanceSchema } from './finance-invoice-appearance.js'
import { FinanceNativeInvoiceIssueSchema, FinanceNativeCreditIssueSchema } from './finance-native-ledger-documents.js'
import { FinanceNativeSeriesCreateSchema } from './finance-native-ledger.js'
import { FinanceNativeActionSchema, FinanceNativeCommandBaseSchema, FinanceNativeHashSchema,
  FinanceNativeIdSchema, FinanceNativeReceiptSchema } from './finance-native-ledger.js'
import { FinanceNativeCommercialFactsSchema, FinanceNativeCorrectionRuleInputSchema,
  FinanceNativeCorrectionRuleResultSchema, FinanceNativeIssueRuleInputSchema,
  FinanceNativeIssueRuleResultSchema, FinanceNativeRuleDateSchema } from './finance-native-rules.js'

/** Dated product commercial facts only. Missing facts remain missing, including VAT status. */
export const FinanceNativeIssuerCommercialProfileSchema = FinanceNativeCommercialFactsSchema.pick({
  legalForm: true, issuerEstablishedCountryCode: true, territory: true, regime: true,
  vatStatus: true, vatStatusValidFrom: true, vatStatusValidThrough: true, issuerContact: true,
  czechRegisterEntry: true, statutoryDisclosures: true, accountingResponsibilityReference: true, ukTaxPointBasis: true,
  enterpriseSizeTier: true, ukVatFxMethod: true,
}).partial().strict().superRefine((value, ctx) => {
  if (value.vatStatusValidFrom && value.vatStatusValidThrough
    && value.vatStatusValidFrom > value.vatStatusValidThrough)
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['vatStatusValidThrough'], message: 'Reversed VAT interval' })
})
export type FinanceNativeIssuerCommercialProfile = z.infer<typeof FinanceNativeIssuerCommercialProfileSchema>

/** Replaces the basic configuration command at the core service boundary, without inventing defaults. */
export const FinanceNativeIssuerSetupSchema = FinanceNativeCommandBaseSchema.extend({
  expectedConfigurationVersion: z.number().int().min(0).max(2147483646),
  configuration: FinanceIssuerConfigurationSchema,
  commercialProfile: FinanceNativeIssuerCommercialProfileSchema.nullable(),
  appearance: FinanceInvoiceAppearanceSchema.nullable().optional(),
}).strict().superRefine((value, ctx) => {
  if (value.configuration.reference.configurationVersion !== value.expectedConfigurationVersion + 1)
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['configuration'], message: 'Configuration must append the next version' })
})
export type FinanceNativeIssuerSetup = z.infer<typeof FinanceNativeIssuerSetupSchema>

export const FinanceNativeProposalEnvelopeSchema = z.object({
  id: FinanceNativeIdSchema, key: FinanceNativeIdSchema, organizationId: FinanceNativeIdSchema,
  teamId: FinanceNativeIdSchema, approverId: FinanceNativeIdSchema, intentHash: FinanceNativeHashSchema,
  expiresAt: z.string().datetime(), receipt: FinanceNativeReceiptSchema.nullable(),
  status: z.enum(['pending', 'completed', 'declined', 'cancelled', 'expired']),
}).strict()

export const FinanceNativeIssuerProposalReviewSchema = z.object({
  command: FinanceNativeIssuerSetupSchema, previousVersionHash: FinanceNativeHashSchema.nullable(),
}).strict()
export const FinanceNativeSeriesProposalReviewSchema = z.object({
  command: FinanceNativeSeriesCreateSchema, issuerConfigurationHash: FinanceNativeHashSchema,
  issuerName: z.string().nullable(),
}).strict()
export const FinanceNativeIssuerProposalSchema = z.discriminatedUnion('operation', [
  FinanceNativeProposalEnvelopeSchema.extend({ operation: z.literal('finance.native.issuer.configure'),
    review: FinanceNativeIssuerProposalReviewSchema }),
  FinanceNativeProposalEnvelopeSchema.extend({ operation: z.literal('finance.native.series.create'),
    review: FinanceNativeSeriesProposalReviewSchema }),
])

export const FinanceNativeIssuerStateSchema = z.object({
  configuration: FinanceIssuerConfigurationSchema,
  commercialProfile: FinanceNativeIssuerCommercialProfileSchema.nullable(),
  appearance: FinanceInvoiceAppearanceSchema.nullable().optional(),
  configurationHash: FinanceNativeHashSchema, operationId: FinanceNativeIdSchema,
  issueReadiness: z.literal('unavailable'),
}).strict()
export type FinanceNativeIssuerState = z.infer<typeof FinanceNativeIssuerStateSchema>
export const FinanceNativeIssuerQuerySchema = z.object({ ledgerId: FinanceNativeIdSchema,
  version: z.number().int().positive().max(2147483647).optional(),
  issuerId: FinanceNativeIdSchema.optional() }).strict()
export const FinanceNativeSeriesQuerySchema = z.object({ ledgerId: FinanceNativeIdSchema,
  seriesId: FinanceNativeIdSchema }).strict()
export const FinanceNativeRecoveryQuerySchema = z.object({ ledgerId: FinanceNativeIdSchema,
  key: FinanceNativeIdSchema, action: FinanceNativeActionSchema }).strict()
export type FinanceNativeRecoveryQuery = z.infer<typeof FinanceNativeRecoveryQuerySchema>
export const FinanceNativeRecoveredOperationSchema = z.object({
  receipt: FinanceNativeReceiptSchema.nullable(),
  // Native commit acceptance is separate from the caller receiving a response or a customer seeing a PDF.
  customerAvailability: z.literal('not_asserted'),
}).strict()
export type FinanceNativeRecoveredOperation = z.infer<typeof FinanceNativeRecoveredOperationSchema>

/** Retains the full accepted input and result, including original issue facts for a correction. */
export const FinanceNativeRuleSnapshotSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('invoice'), input: FinanceNativeIssueRuleInputSchema,
    result: FinanceNativeIssueRuleResultSchema.options[1] }).strict(),
  z.object({ kind: z.literal('credit'), input: FinanceNativeCorrectionRuleInputSchema,
    result: FinanceNativeCorrectionRuleResultSchema.options[1] }).strict(),
])
export type FinanceNativeRuleSnapshot = z.infer<typeof FinanceNativeRuleSnapshotSchema>
export const FinanceNativeDocumentEvidenceSchema = z.object({
  documentId: FinanceNativeIdSchema, operationId: FinanceNativeIdSchema,
  rules: FinanceNativeRuleSnapshotSchema, evidenceHash: FinanceNativeHashSchema,
  minimumRetainThrough: FinanceNativeRuleDateSchema, legalHold: z.boolean(),
  preparation: z.object({ kind: z.literal('accepted_commercial_content'),
    customerAvailability: z.literal('not_evidenced') }).strict(),
}).strict()
export type FinanceNativeDocumentEvidence = z.infer<typeof FinanceNativeDocumentEvidenceSchema>

/** Actual writers bind reviewed country facts into the operation hash, not only an ambient callback closure. */
export const FinanceNativeInvoiceCommitSchema = FinanceNativeInvoiceIssueSchema.extend({
  facts: FinanceNativeCommercialFactsSchema,
}).strict()
export type FinanceNativeInvoiceCommit = z.infer<typeof FinanceNativeInvoiceCommitSchema>
export const FinanceNativeCreditCommitSchema = FinanceNativeCreditIssueSchema.innerType().extend({
  correction: FinanceNativeCorrectionRuleInputSchema.pick({ correctionCase: true, eventDate: true,
    awarenessDate: true, vatStatusUnchanged: true, refundOrOffsetDate: true, accountingPeriodEnd: true,
    vatPeriodEnd: true, retentionExtensionThrough: true, legalHold: true }),
  lines: FinanceNativeCorrectionRuleInputSchema.shape.lines,
}).strict().superRefine((value, ctx) => {
  if (new Set(value.lines.map(line => line.lineId)).size !== value.lines.length
    || value.lines.some(line => !/[1-9]/.test(line.netAmount)))
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lines'], message: 'Unique positive corrected lines required' })
})
export type FinanceNativeCreditCommit = z.infer<typeof FinanceNativeCreditCommitSchema>
