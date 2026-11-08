import { z } from 'zod'
import { FinanceIssuerConfigurationSchema } from './finance-issuer.js'
import { FinanceNativeActionSchema, FinanceNativeCommandBaseSchema, FinanceNativeHashSchema,
  FinanceNativeIdSchema, FinanceNativeReceiptSchema } from './finance-native-ledger.js'
import { FinanceNativeCommercialFactsSchema, FinanceNativeCorrectionRuleInputSchema,
  FinanceNativeCorrectionRuleResultSchema, FinanceNativeIssueRuleInputSchema,
  FinanceNativeIssueRuleResultSchema, FinanceNativeRuleDateSchema } from './finance-native-rules.js'

/** Dated product commercial facts only. Missing facts remain missing, including VAT status. */
export const FinanceNativeIssuerCommercialProfileSchema = FinanceNativeCommercialFactsSchema.pick({
  legalForm: true, issuerEstablishedCountryCode: true, territory: true, regime: true,
  vatStatus: true, vatStatusValidFrom: true, vatStatusValidThrough: true, issuerContact: true,
  czechRegisterEntry: true, accountingResponsibilityReference: true, ukTaxPointBasis: true,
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
}).strict().superRefine((value, ctx) => {
  if (value.configuration.reference.configurationVersion !== value.expectedConfigurationVersion + 1)
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['configuration'], message: 'Configuration must append the next version' })
})
export type FinanceNativeIssuerSetup = z.infer<typeof FinanceNativeIssuerSetupSchema>

export const FinanceNativeIssuerStateSchema = z.object({
  configuration: FinanceIssuerConfigurationSchema,
  commercialProfile: FinanceNativeIssuerCommercialProfileSchema.nullable(),
  configurationHash: FinanceNativeHashSchema, operationId: FinanceNativeIdSchema,
  issueReadiness: z.literal('unavailable'),
}).strict()
export type FinanceNativeIssuerState = z.infer<typeof FinanceNativeIssuerStateSchema>
export const FinanceNativeIssuerQuerySchema = z.object({ ledgerId: FinanceNativeIdSchema,
  version: z.number().int().positive().max(2147483647).optional() }).strict()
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
