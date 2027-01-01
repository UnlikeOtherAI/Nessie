import { z } from 'zod'
import { EuUkCountryCodeSchema } from './finance-entities.js'

export const CountryExportFormatSchema = z.enum([
  'csv',
  'json',
  'xml',
  'txt',
  'sie4',
])
export type CountryExportFormat = z.infer<typeof CountryExportFormatSchema>

export const CountryExportConformanceLevelSchema = z.enum([
  'working_paper',
  'structured_draft',
])
export type CountryExportConformanceLevel = z.infer<typeof CountryExportConformanceLevelSchema>

export const CountryExportArtifactSchema = z.object({
  id: z.string(),
  filename: z.string(),
  format: CountryExportFormatSchema,
  mimeType: z.string(),
  dialect: z.string(),
  conformanceLevel: CountryExportConformanceLevelSchema.default('working_paper'),
  byteLength: z.number().int().nonnegative(),
}).strict()
export type CountryExportArtifactSummary = z.infer<typeof CountryExportArtifactSchema>

export const CountryIdentifierVerificationLevelSchema = z.enum([
  'checksum_verified',
  'format_only',
])
export type CountryIdentifierVerificationLevel = z.infer<typeof CountryIdentifierVerificationLevelSchema>

export const CountryTaxInvoiceInputSchema = z.object({
  id: z.string().min(1),
  number: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  customerName: z.string().min(1),
  customerCountry: z.string().length(2),
  /** Sterling VAT shown on the source document, signed for credits. */
  gbVatAmount: z.number().finite().optional(),
  /** UK VAT tax point or input VAT claim date, when different from the document date. */
  gbVatDate: z.string().date().optional(),
  gbGoodsDispatchedFromNiToEu: z.boolean().optional(),
  customerVatNumber: z.string().nullable().optional(),
  netAmount: z.number(),
  vatRatePercent: z.number().min(0).max(100),
  vatTreatment: z.enum([
    'domestic_standard',
    'domestic_reduced',
    'zero_rated',
    'exempt',
    'intra_eu_b2b',
    'export_non_eu',
    'reverse_charge',
  ]).default('domestic_standard'),
  currency: z.string().length(3).optional(),
  fxRateToFunctional: z.number().positive().optional(),
  fxRateDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
}).strict()
export type CountryTaxInvoiceInput = z.infer<typeof CountryTaxInvoiceInputSchema>

export const CountryTaxReceiptInputSchema = z.object({
  id: z.string().min(1),
  number: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  supplierName: z.string().min(1),
  supplierCountry: z.string().length(2),
  gbVatAmount: z.number().finite().optional(),
  /** UK VAT tax point or input VAT claim date, when different from the document date. */
  gbVatDate: z.string().date().optional(),
  gbPurchaseTreatment: z.enum(['domestic_reverse_charge', 'international_services', 'gold', 'ni_eu_acquisition', 'postponed_import']).optional(),
  supplierVatNumber: z.string().nullable().optional(),
  category: z.enum([
    'operating_expense',
    'cost_of_sales',
    'capital_equipment',
    'rd_qualifying',
    'entertainment_non_deductible',
    'rent',
    'professional_services',
  ]).default('operating_expense'),
  netAmount: z.number(),
  vatRatePercent: z.number().min(0).max(100),
  vatDeductiblePercent: z.number().min(0).max(100).default(100),
  reverseCharge: z.boolean().default(false),
  currency: z.string().length(3).optional(),
  fxRateToFunctional: z.number().positive().optional(),
  fxRateDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
}).strict()
export type CountryTaxReceiptInput = z.infer<typeof CountryTaxReceiptInputSchema>

export const CountryTaxEmployeeInputSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  annualGrossSalary: z.number().min(0),
  annualPaymentsCount: z.number().int().min(12).max(14).default(12),
  regionCode: z.string().optional(),
  isDirector: z.boolean().default(false),
  dependentsCount: z.number().int().min(0).default(0),
  churchTaxOptIn: z.boolean().default(false),
}).strict()
export type CountryTaxEmployeeInput = z.infer<typeof CountryTaxEmployeeInputSchema>

export const CountryTaxDividendInputSchema = z.object({
  grossAmount: z.number().min(0),
  recipientKind: z
    .enum(['resident_individual', 'eu_parent_company', 'non_resident_individual'])
    .default('resident_individual'),
  nonDom: z.boolean().default(false),
}).strict()
export type CountryTaxDividendInput = z.infer<typeof CountryTaxDividendInputSchema>

export const CountryTaxCalculationRequestSchema = z.object({
  countryCode: EuUkCountryCodeSchema,
  taxYear: z.number().int().min(2025).max(2027).default(2026),
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  entityName: z.string().min(1),
  entityKind: z.enum(['company', 'sole_trader', 'personal']).default('company'),
  regionCode: z.string().optional(),
  localMultiplier: z.number().positive().optional(),
  /** Only standard invoice accounting is implemented for UK working papers. */
  gbVatScheme: z.literal('standard').optional(),
  vatRegistered: z.boolean().default(true),
  isSme: z.boolean().default(true),
  associatedCompaniesCount: z.number().int().min(0).optional(),
  exemptAbghDistributions: z.number().min(0).optional(),
  accountingPeriodDays: z.number().int().min(1).max(366).optional(),
  claimEmploymentAllowance: z.boolean().optional(),
  balanceSheetTotal: z.number().min(0).optional(),
  unitaryNetWorth: z.number().min(0).optional(),
  priorYearCitForNwtCredit: z.number().min(0).optional(),
  /** Luxembourg §8a VStG: set true only when the company allocates a 5-year special NWT reserve (5x the reduction). */
  nwtFiveYearReserveElected: z.boolean().optional(),
  annualTurnoverOverride: z.number().min(0).optional(),
  priorLossesBroughtForward: z.number().min(0).default(0),
  invoices: z.array(CountryTaxInvoiceInputSchema).default([]),
  receipts: z.array(CountryTaxReceiptInputSchema).default([]),
  employees: z.array(CountryTaxEmployeeInputSchema).default([]),
  dividendDistribution: CountryTaxDividendInputSchema.optional(),
  personalCapitalGain: z.object({
    amount: z.number().min(0),
    grossProceeds: z.number().min(0).optional(),
    assetClass: z.enum(['listed_shares', 'crypto', 'real_estate']).default('listed_shares'),
    holdingMonths: z.number().int().min(0).default(6),
    holdingPeriodMonths: z.number().int().min(0).optional(),
    disposalDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    localIntermediary: z.boolean().optional(),
  }).optional(),
  soleTraderAnnualProfit: z.number().min(0).optional(),
}).strict()
export type CountryTaxCalculationRequest = z.infer<typeof CountryTaxCalculationRequestSchema>

export const CountryTaxLineItemSchema = z.object({
  code: z.string(),
  label: z.string(),
  base: z.number(),
  ratePercent: z.number().nullable(),
  amount: z.number(),
  statutoryRef: z.string().optional(),
}).strict()
export type CountryTaxLineItem = z.infer<typeof CountryTaxLineItemSchema>

export const CountryTaxCalculationResultSchema = z.object({
  countryCode: EuUkCountryCodeSchema,
  countryName: z.string(),
  taxYear: z.number().int(),
  currency: z.string().length(3),
  handlerClass: z.string(),
  legislationVersion: z.string(),
  vat: z.object({
    standardRatePercent: z.number(),
    outputVat: z.number(),
    reverseChargeOutputVat: z.number(),
    deductibleInputVat: z.number(),
    netVatPayable: z.number(),
    totalTaxableSalesNet: z.number(),
    totalPurchasesNet: z.number(),
    boxes: z.record(z.string(), z.number()),
  }).strict(),
  corporateTax: z.object({
    accountingProfitBeforeTax: z.number(),
    nonDeductibleAdjustments: z.number(),
    taxableProfit: z.number(),
    nationalCit: z.number(),
    surchargesAndLocalTradeTax: z.number(),
    totalCorporateTax: z.number(),
    effectiveRatePercent: z.number(),
    netProfitAfterTax: z.number(),
    distributionModel: z.enum(['accrual', 'distributed_profit', 'full_imputation']),
    shareholderRefundEstimate: z.number().min(0).optional(),
    breakdown: z.array(CountryTaxLineItemSchema),
  }).strict(),
  payroll: z.object({
    totalGrossPayroll: z.number(),
    totalEmployeeIncomeTax: z.number(),
    totalEmployeeSocialContributions: z.number(),
    totalEmployeeNetPay: z.number(),
    totalEmployerSocialContributions: z.number(),
    employmentAllowanceApplied: z.number().min(0).optional(),
    totalEmployerCost: z.number(),
    employees: z.array(z.object({
      id: z.string(),
      name: z.string(),
      grossSalary: z.number(),
      incomeTax: z.number(),
      employeeSocial: z.number(),
      netPay: z.number(),
      employerSocial: z.number(),
      totalEmployerCost: z.number(),
      breakdown: z.array(CountryTaxLineItemSchema),
    }).strict()),
  }).strict(),
  personalAndDistribution: z.object({
    dividendGross: z.number(),
    dividendTaxWithheld: z.number(),
    dividendNetCash: z.number(),
    capitalGainAmount: z.number(),
    capitalGainTax: z.number(),
    soleTraderProfit: z.number(),
    soleTraderIncomeTax: z.number(),
    soleTraderSocialContributions: z.number(),
    soleTraderNetTakeHome: z.number(),
    breakdown: z.array(CountryTaxLineItemSchema),
  }).strict(),
  exports: z.array(CountryExportArtifactSchema),
  identifierChecks: z.array(z.object({
    kind: z.string(),
    value: z.string(),
    valid: z.boolean(),
    verificationLevel: CountryIdentifierVerificationLevelSchema.default('format_only'),
    reason: z.string().optional(),
  }).strict()),
  statutoryNotes: z.array(z.string()),
}).strict()
export type CountryTaxCalculationResult = z.infer<typeof CountryTaxCalculationResultSchema>
