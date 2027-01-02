import { z } from 'zod'
import { CountryTaxCalculationRequestSchema } from './finance-country-tax.js'
import { EuUkCountryCodeSchema } from './finance-entities.js'

export const FINANCE_IMPORT_MAX_BYTES = 1_000_000
export const FINANCE_IMPORT_MAX_ROWS = 500
export const FINANCE_SCRIPT_MAX_BYTES = 16_000
export const FINANCE_SCRIPT_MAX_ASSERTIONS = 100
export const FINANCE_SCRIPT_MAX_EXPR_DEPTH = 24

export const FinanceImportKindSchema = z.enum([
  'invoices',
  'receipts',
  'employees',
  'obligations',
])
export type FinanceImportKind = z.infer<typeof FinanceImportKindSchema>

export const FinanceImportFormatSchema = z.enum(['csv', 'json'])
export type FinanceImportFormat = z.infer<typeof FinanceImportFormatSchema>

export const FinanceCsvDelimiterSchema = z.enum([',', ';', '\t'])
export type FinanceCsvDelimiter = z.infer<typeof FinanceCsvDelimiterSchema>

export const FinanceImportRequestSchema = z.object({
  kind: FinanceImportKindSchema,
  format: FinanceImportFormatSchema,
  content: z.string().max(FINANCE_IMPORT_MAX_BYTES),
  delimiter: FinanceCsvDelimiterSchema.optional(),
}).strict()
export type FinanceImportRequest = z.infer<typeof FinanceImportRequestSchema>

export const FinanceImportRowErrorSchema = z.object({
  row: z.number().int().positive(),
  message: z.string(),
}).strict()
export type FinanceImportRowError = z.infer<typeof FinanceImportRowErrorSchema>

export const FinanceImportResultSchema = z.object({
  kind: FinanceImportKindSchema,
  totalRows: z.number().int().nonnegative(),
  validCount: z.number().int().nonnegative(),
  errorCount: z.number().int().nonnegative(),
  rows: z.array(z.unknown()),
  errors: z.array(FinanceImportRowErrorSchema),
}).strict()
export type FinanceImportResult = z.infer<typeof FinanceImportResultSchema>

export const FinanceExportKindSchema = z.enum([
  'tax_summary',
  'statutory_dialect',
  'obligations',
  'invoices',
  'receipts',
])
export type FinanceExportKind = z.infer<typeof FinanceExportKindSchema>

export const FinanceExportFormatSchema = z.enum(['csv', 'json', 'statutory'])
export type FinanceExportFormat = z.infer<typeof FinanceExportFormatSchema>

export const FinanceExportRequestSchema = z.object({
  kind: FinanceExportKindSchema,
  format: FinanceExportFormatSchema,
  dataset: CountryTaxCalculationRequestSchema,
  delimiter: FinanceCsvDelimiterSchema.optional(),
  obligations: z.array(z.record(z.string(), z.unknown())).max(FINANCE_IMPORT_MAX_ROWS).optional(),
}).strict()
export type FinanceExportRequest = z.infer<typeof FinanceExportRequestSchema>

export const FinanceVerificationOpSchema = z.enum([
  '==',
  '!=',
  '<=',
  '>=',
  '<',
  '>',
  'approx',
])
export type FinanceVerificationOp = z.infer<typeof FinanceVerificationOpSchema>

export const FinanceVerificationAssertionSchema = z.object({
  id: z.string().min(1).max(120),
  label: z.string().max(240).optional(),
  actualExpr: z.string().min(1).max(500),
  op: FinanceVerificationOpSchema,
  expected: z.number().finite().optional(),
  expectedExpr: z.string().min(1).max(500).optional(),
  tolerance: z.number().finite().nonnegative().optional(),
}).strict()
export type FinanceVerificationAssertion = z.infer<typeof FinanceVerificationAssertionSchema>

export const FinanceVerificationSummarySchema = z.object({
  netVatPayable: z.number(),
  totalCorporateTax: z.number(),
  totalEmployerCost: z.number(),
  totalEmployeeNetPay: z.number(),
  dividendTaxWithheld: z.number(),
}).strict()
export type FinanceVerificationSummary = z.infer<typeof FinanceVerificationSummarySchema>

export const FinanceVerificationScriptRequestSchema = z.object({
  name: z.string().min(1).max(160),
  countryCode: EuUkCountryCodeSchema,
  taxYear: z.number().int().min(2025).max(2027),
  dataset: CountryTaxCalculationRequestSchema,
  assertions: z.array(FinanceVerificationAssertionSchema).max(FINANCE_SCRIPT_MAX_ASSERTIONS).optional(),
  scriptText: z.string().max(FINANCE_SCRIPT_MAX_BYTES).optional(),
  inputRows: z.array(z.record(z.string(), z.unknown())).max(FINANCE_IMPORT_MAX_ROWS).optional(),
  transformedRows: z.array(z.record(z.string(), z.unknown())).max(FINANCE_IMPORT_MAX_ROWS).optional(),
}).strict()
export type FinanceVerificationScriptRequest = z.infer<typeof FinanceVerificationScriptRequestSchema>

export const FinanceVerificationAssertionResultSchema = z.object({
  id: z.string(),
  label: z.string(),
  passed: z.boolean(),
  actual: z.number().nullable(),
  expected: z.number().nullable(),
  delta: z.number().nullable(),
  error: z.string().optional(),
}).strict()
export type FinanceVerificationAssertionResult = z.infer<typeof FinanceVerificationAssertionResultSchema>

export const FinanceVerificationScriptResultSchema = z.object({
  name: z.string(),
  countryCode: EuUkCountryCodeSchema,
  taxYear: z.number().int(),
  passed: z.boolean(),
  passedCount: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
  durationMs: z.number().nonnegative(),
  results: z.array(FinanceVerificationAssertionResultSchema),
  summary: FinanceVerificationSummarySchema,
  inputDigest: z.string(),
  outputDigest: z.string(),
}).strict()
export type FinanceVerificationScriptResult = z.infer<typeof FinanceVerificationScriptResultSchema>

export const AdversarialModelTierSchema = z.enum(['low', 'medium', 'high', 'max'])
export type AdversarialModelTier = z.infer<typeof AdversarialModelTierSchema>

export const AdversarialModelCandidateSchema = z.object({
  provider: z.string().min(1).max(80),
  model: z.string().min(1).max(160),
  tier: AdversarialModelTierSchema,
  effort: z.string().max(40).optional(),
}).strict()
export type AdversarialModelCandidate = z.infer<typeof AdversarialModelCandidateSchema>

export const AdversarialClaimedTotalsSchema = z.object({
  netVatPayable: z.number().finite().optional(),
  totalCorporateTax: z.number().finite().optional(),
  totalEmployeeIncomeTax: z.number().finite().optional(),
  totalEmployerCost: z.number().finite().optional(),
  dividendTaxWithheld: z.number().finite().optional(),
}).strict()
export type AdversarialClaimedTotals = z.infer<typeof AdversarialClaimedTotalsSchema>

export const AdversarialIdentifiersSchema = z.object({
  vatNumber: z.string().max(80).optional(),
  companyRegistrationNumber: z.string().max(80).optional(),
  personalTin: z.string().max(80).optional(),
}).strict()
export type AdversarialIdentifiers = z.infer<typeof AdversarialIdentifiersSchema>

export const AdversarialReviewRequestSchema = z.object({
  countryCode: EuUkCountryCodeSchema,
  taxYear: z.number().int().min(2025).max(2027),
  dataset: CountryTaxCalculationRequestSchema,
  claimedTotals: AdversarialClaimedTotalsSchema.optional(),
  identifiers: AdversarialIdentifiersSchema.optional(),
  scriptText: z.string().max(FINANCE_SCRIPT_MAX_BYTES).optional(),
  assertions: z.array(FinanceVerificationAssertionSchema).max(FINANCE_SCRIPT_MAX_ASSERTIONS).optional(),
  primaryModel: AdversarialModelCandidateSchema,
  availableModels: z.array(AdversarialModelCandidateSchema).max(64).optional(),
}).strict()
export type AdversarialReviewRequest = z.infer<typeof AdversarialReviewRequestSchema>

export const AdversarialFindingSeveritySchema = z.enum(['critical', 'warning', 'info'])
export type AdversarialFindingSeverity = z.infer<typeof AdversarialFindingSeveritySchema>

export const AdversarialFindingSchema = z.object({
  severity: AdversarialFindingSeveritySchema,
  code: z.string().min(1).max(80),
  message: z.string(),
  expected: z.union([z.number(), z.string()]).optional(),
  actual: z.union([z.number(), z.string()]).optional(),
}).strict()
export type AdversarialFinding = z.infer<typeof AdversarialFindingSchema>

export const AdversarialIndependentSummarySchema = z.object({
  netVatPayable: z.number(),
  totalCorporateTax: z.number(),
  totalEmployeeIncomeTax: z.number(),
  totalEmployerCost: z.number(),
  totalEmployeeNetPay: z.number(),
  dividendTaxWithheld: z.number(),
}).strict()
export type AdversarialIndependentSummary = z.infer<typeof AdversarialIndependentSummarySchema>

export const AdversarialReviewReportSchema = z.object({
  verdict: z.enum(['PENDING_INDEPENDENT_REVIEW', 'NEEDS_CORRECTION']),
  deterministicChecksPassed: z.boolean(),
  independentReviewExecuted: z.boolean(),
  reviewerAvailable: z.boolean(),
  inputDigest: z.string(),
  engineVersion: z.string(),
  primaryModel: AdversarialModelCandidateSchema,
  reviewerModel: AdversarialModelCandidateSchema,
  crossFamily: z.boolean(),
  sameWeightTier: z.boolean(),
  modelSelectionReason: z.string(),
  findings: z.array(AdversarialFindingSchema),
  scriptResult: FinanceVerificationScriptResultSchema.nullable(),
  independentSummary: AdversarialIndependentSummarySchema.nullable(),
  reviewerBrief: z.string(),
}).strict()
export type AdversarialReviewReport = z.infer<typeof AdversarialReviewReportSchema>
