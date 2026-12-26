import { z } from 'zod'
import { EuUkCountryCodeSchema } from './finance-entities.js'
import { FinanceIssuerConfigurationSchema, FinanceIssuerRulesetSchema, FinancePolicyReferenceSchema } from './finance-issuer.js'
import { FinanceIssuerStatutoryDisclosuresSchema } from './finance-invoice-appearance.js'
import {
  FINANCE_NATIVE_EU_UK_ISSUER_RULESETS,
  FINANCE_NATIVE_RULES_V2_EFFECTIVE_FROM,
  FINANCE_NATIVE_RULES_V2_EFFECTIVE_THROUGH,
  FINANCE_NATIVE_RULES_V2_VERSION,
  FINANCE_NATIVE_RULE_V2_SOURCE_DATE,
  FinanceEInvoicing2026StatusSchema,
  FinanceInvoicingLegalFormSchema,
  FinanceInvoicingTerritorySchema,
} from './finance-invoicing-jurisdictions/index.js'
import { FinanceDraftContentSchema, FinanceDraftPreviewSchema } from './finance-drafts.js'
import { FinanceAcceptedLineSchema, FinanceNonnegativeAmountSchema, FinanceTaxComponentAmountSchema, FinanceQuantitySchema } from './finance-money.js'

/** Compile-time pins prevent a future generic money upgrade from silently changing this rules version. */
export const FINANCE_NATIVE_MONEY_POLICY_VERSION = 'finance-line-half-up-v1' as const
export const FINANCE_NATIVE_CURRENCY_CATALOGUE_VERSION = 'finance-currencies-v1' as const
export const FINANCE_NATIVE_RULES_VERSION = '2026-11-08.v1' as const
export const FINANCE_NATIVE_RULES_EFFECTIVE_FROM = '2026-01-01' as const
export const FINANCE_NATIVE_RULES_EFFECTIVE_THROUGH = '2026-12-31' as const
const version = FINANCE_NATIVE_RULES_VERSION
const policy = (id: string) => Object.freeze({ id, version })
/** Pin official source versions; these references are not a promise of universal case coverage. */
export const FINANCE_NATIVE_RULE_SOURCE_DATE = '2026-11-08' as const
export const FINANCE_NATIVE_RULE_SOURCES = Object.freeze(([
  ['UK-1', 'https://www.gov.uk/invoicing-and-taking-payment-from-customers/invoices-what-they-must-include', 'Accessed 2026-11-08'],
  ['UK-2', 'https://www.legislation.gov.uk/uksi/1995/2518/regulation/14', 'Regulation 14, current 2026-11-08'],
  ['UK-3', 'https://www.gov.uk/guidance/vat-guide-notice-700', 'Updated 2026-06-25; sections 17.5, 18.2'],
  ['UK-4', 'https://www.gov.uk/hmrc-internal-manuals/vat-time-of-supply/vattos5235', 'Accessed 2026-11-08'],
  ['UK-6', 'https://www.gov.uk/hmrc-internal-manuals/vat-trader-records/vatrec12030', 'Accessed 2026-11-08'],
  ['UK-7', 'https://www.legislation.gov.uk/uksi/1995/2518/regulation/15C', 'Price-change rules effective 2019-09-01'],
  ['UK-8', 'https://www.gov.uk/guidance/record-keeping-for-vat-notice-70021', 'Accessed 2026-11-08'],
  ['UK-9', 'https://www.gov.uk/guidance/electronic-invoicing-notice-70063', 'Accessed 2026-11-08'],
  ['UK-13', 'https://www.gov.uk/running-a-limited-company/company-and-accounting-records', 'Accessed 2026-11-08'],
  ['CZ-1', 'https://e-sbirka.gov.cz/sb/2004/235/2026-01-01', 'Effective 2026-01-01 through 2026-12-31; sections 4, 21, 28, 29, 35, 37, 42, 45'],
  ['CZ-2', 'https://e-sbirka.gov.cz/sb/2012/89/2026-01-01', '2026 consolidation; section 435'],
  ['CZ-3', 'https://e-sbirka.gov.cz/sb/1991/563/2026-01-01', '2026 consolidation; sections 11, 31, 32'],
  ['CZ-4', 'https://financnisprava.gov.cz/cs/financni-sprava/novinky/novinky-2019/vypocet-dph-a-zaokrouhlovani-od-1-10-2019',
    'Published 2019-10-14; mandatory method from 2019-10-01'],
  ['CZ-7', 'https://e-sbirka.gov.cz/sb/2009/280/2026-01-01#par_146-odst_3', '2026 consolidation; section 146(3)'],
] as const).map(([id, url, sourceVersion]) => Object.freeze({ id, url, sourceVersion,
  accessedOn: FINANCE_NATIVE_RULE_SOURCE_DATE })))
export const FINANCE_NATIVE_NUMBERING_POLICY = policy('native-issuer-series-no-reuse')
export const FINANCE_NATIVE_CORRECTION_POLICY = policy('native-linked-credit-concordant-rounding')
/** Executable rule catalogue only. Its presence never enables native effects. */
export const FINANCE_NATIVE_ISSUER_RULESETS = Object.freeze((['GB', 'CZ'] as const).map(country =>
  FinanceIssuerRulesetSchema.parse({
    reference: policy('native-' + country.toLowerCase() + '-domestic-b2b'), issuingCountryCode: country,
    supportedCurrencyCodes: ['GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD'],
    taxPolicy: policy('native-' + country.toLowerCase() + '-ordinary-nonvat-standard'),
    roundingPolicy: policy('native-' + country.toLowerCase() + '-exclusive-concordant-half-up'),
    numberingPolicy: FINANCE_NATIVE_NUMBERING_POLICY, correctionPolicy: FINANCE_NATIVE_CORRECTION_POLICY,
    retentionPolicy: policy('native-' + country.toLowerCase() + '-company-retention-floor'),
    requiredIssuerFields: country === 'CZ' ? ['legal_name', 'postal_address', 'registration']
      : ['legal_name', 'postal_address'],
  })))

for (const rule of FINANCE_NATIVE_ISSUER_RULESETS) {
  Object.freeze(rule.supportedCurrencyCodes)
  Object.freeze(rule.requiredIssuerFields)
}
export { FINANCE_NATIVE_EU_UK_ISSUER_RULESETS }
/** Combined v1 (historical GB/CZ) + v2 (all 28 EU27 + UK) executable ruleset catalogue. */
export const FINANCE_NATIVE_ALL_ISSUER_RULESETS = Object.freeze([
  ...FINANCE_NATIVE_ISSUER_RULESETS,
  ...FINANCE_NATIVE_EU_UK_ISSUER_RULESETS,
])
/** The issue and supply dates each rules version admits. Labels, refusals and evaluators all read this one window. */
export const financeNativeRulesWindow = (version: string | null | undefined):
{ effectiveFrom: string; effectiveThrough: string } | null =>
  version === FINANCE_NATIVE_RULES_VERSION
    ? { effectiveFrom: FINANCE_NATIVE_RULES_EFFECTIVE_FROM, effectiveThrough: FINANCE_NATIVE_RULES_EFFECTIVE_THROUGH }
    : version === FINANCE_NATIVE_RULES_V2_VERSION
      ? { effectiveFrom: FINANCE_NATIVE_RULES_V2_EFFECTIVE_FROM,
        effectiveThrough: FINANCE_NATIVE_RULES_V2_EFFECTIVE_THROUGH }
      : null

const Id = z.string().uuid()
const Text = z.string().trim().min(1).max(500)
const DocumentNumber = z.string().min(1).max(500).refine(value => value.trim().length > 0, 'Empty document number')
const Country = z.string().regex(/^[A-Z]{2}$(?![\s\S])/)
export const FinanceNativeRuleDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(value + 'T00:00:00.000Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}, 'Invalid calendar date')
const DateValue = FinanceNativeRuleDateSchema

/** A reference supplied by current service admission, never a caller grant or copied UOA profile. */
export const FinanceNativeRuleContextSchema = z.object({
  organizationId: Id, teamId: Id, operationId: Id,
  actor: z.object({ type: z.enum(['user', 'agent']), id: Id }).strict(),
}).strict()
export type FinanceNativeRuleContext = z.infer<typeof FinanceNativeRuleContextSchema>

export const FinanceNativeCommercialFactsSchema = z.object({
  legalForm: FinanceInvoicingLegalFormSchema,
  issuerEstablishedCountryCode: Country, debtorEstablishedCountryCode: Country,
  placeOfSupplyCountryCode: Country,
  territory: FinanceInvoicingTerritorySchema,
  recipientKind: z.enum(['business', 'consumer', 'public_authority']),
  supplyKind: z.enum(['goods', 'services', 'other']),
  supplyStatus: z.enum(['completed', 'advance', 'continuous', 'instalment', 'other']),
  regime: z.enum(['ordinary', 'cash_accounting', 'flat_rate', 'margin', 'vat_group', 'self_billing', 'other']),
  discountTreatment: z.enum(['none', 'unconditional_before_tax', 'conditional', 'other']),
  earlierPaymentOrInvoice: z.boolean(), supplyDate: DateValue, taxPointDate: DateValue.nullable(),
  // Dated issuer commercial policy, never an authority or delivery receipt. Null means unestablished.
  ukTaxPointBasis: z.object({ method: z.enum(['invoice_within_14_days', 'elected_basic']),
    validFrom: DateValue, validThrough: DateValue.nullable(), evidenceReference: Id }).strict().nullable(),
  taxTreatment: z.enum(['non_registered_domestic', 'domestic_standard', 'reduced', 'zero', 'exempt',
    'reverse_charge', 'out_of_scope', 'unknown']),
  vatStatus: z.enum(['non_registered', 'registered', 'identified_person', 'unknown']),
  vatStatusValidFrom: DateValue, vatStatusValidThrough: DateValue.nullable(),
  issuerContact: Text,
  czechRegisterEntry: Text.nullable(),
  statutoryDisclosures: FinanceIssuerStatutoryDisclosuresSchema.nullable().optional(),
  recipientTaxIdentifier: z.discriminatedUnion('status', [
    z.object({ status: z.literal('not_allocated') }).strict(),
    z.object({ status: z.literal('allocated'), value: Text }).strict(),
    z.object({ status: z.literal('unknown') }).strict(),
  ]),
  dueDateBasis: z.enum(['agreed_date', 'statutory_trigger_unknown', 'other']),
  electronicRecipientAgreement: z.boolean(), plannedAvailabilityDate: DateValue,
  accountingPeriodEnd: DateValue, vatPeriodEnd: DateValue.nullable(),
  retentionExtensionThrough: DateValue.nullable(), legalHold: z.boolean(),
  accountingResponsibilityReference: Id.nullable(),
  // Optional enterprise size tier for phased national e-invoicing/e-reporting mandates
  // (e.g. FR Sep 2026 large/ETI/VAT group vs Sep 2027 SME/micro).
  enterpriseSizeTier: z.enum(['large_or_eti', 'vat_group', 'sme_or_micro']).optional(),
  // Optional adopted UK VAT FX conversion method (HMRC tertiary legislation prohibits
  // switching from HMRC period rates without HMRC agreement).
  ukVatFxMethod: z.enum(['market_selling', 'hmrc_period']).optional(),
  // Explicit local-currency FX rate required when VAT is charged in a foreign currency (Art. 230 / Reg 14).
  localTaxFx: z.object({ method: z.enum(['cnb_daily', 'ecb', 'hmrc_period', 'market_selling', 'national_central_bank', 'other']),
    sourceCurrency: z.string().regex(/^[A-Z]{3}$(?![\s\S])/),
    targetCurrency: z.enum(['GBP', 'EUR', 'CZK', 'DKK', 'HUF', 'PLN', 'RON', 'SEK']),
    sourceUnits: z.string().regex(/^[1-9][0-9]{0,11}$(?![\s\S])/),
    targetUnits: z.string().regex(/^(0|[1-9][0-9]{0,11})(\.[0-9]{1,8})?$(?![\s\S])/)
      .refine(value => /[1-9]/.test(value), 'FX units must be positive'),
    effectiveDate: DateValue, sourceReference: Text }).strict().nullable(),
}).strict()
export type FinanceNativeCommercialFacts = z.infer<typeof FinanceNativeCommercialFactsSchema>

export const FinanceNativeIssueRuleInputSchema = z.object({
  contractVersion: z.literal(1), context: FinanceNativeRuleContextSchema,
  issuer: FinanceIssuerConfigurationSchema, draft: FinanceDraftContentSchema,
  calculation: FinanceDraftPreviewSchema, facts: FinanceNativeCommercialFactsSchema,
  numbering: z.object({ seriesId: Id, issuerId: Id, policy: FinancePolicyReferenceSchema }).strict(),
}).strict()
export type FinanceNativeIssueRuleInput = z.infer<typeof FinanceNativeIssueRuleInputSchema>

export const FinanceNativeRuleFailureSchema = z.object({
  path: z.array(z.union([z.string(), z.number().int().nonnegative()])),
  code: z.enum(['invalid_input', 'scope_mismatch', 'issuer_country_unsupported', 'ruleset_mismatch',
    'retention_policy_mismatch', 'issuer_incomplete', 'legal_form_unsupported', 'registration_invalid',
    'vat_status_unsupported', 'vat_status_dates_invalid', 'recipient_incomplete', 'line_particulars_incomplete', 'recipient_tax_identifier_missing',
    'domestic_facts_required', 'scenario_unsupported', 'tax_treatment_unsupported', 'tax_shape_mismatch',
    'date_outside_rules_version', 'issue_date_invalid', 'tax_point_mismatch', 'issue_deadline_unsupported',
    'due_terms_required', 'due_terms_unsupported', 'electronic_agreement_required', 'availability_date_mismatch', 'tax_point_basis_unsupported',
    'numbering_policy_mismatch', 'calculation_mismatch', 'calculation_invalid', 'tax_base_rounding_unsupported',
    'tax_group_rounding_unsupported', 'local_tax_fx_missing', 'vat_fx_policy_unsupported', 'unexpected_tax_fx',
    'retention_period_invalid', 'responsibility_reference_required', 'issuer_intent_mismatch',
    'e_invoicing_clearance_required',
    'correction_case_unsupported', 'correction_dates_invalid', 'correction_window_unsupported',
    'original_reference_invalid', 'correction_state_invalid', 'correction_capacity_exceeded',
    'correction_rounding_unsupported', 'correction_lines_invalid']),
}).strict()
export type FinanceNativeRuleFailure = z.infer<typeof FinanceNativeRuleFailureSchema>

/** Why dates or a rule set stopped a preparation, so a person can be told what to change. No commercial values. */
export const FinanceNativeRulesRefusalSchema = z.object({
  reason: z.enum(['later_rules', 'outside_rules', 'credit_rules_ended', 'credit_rules_differ', 'e_invoicing_required']),
  effectiveFrom: DateValue, effectiveThrough: DateValue,
}).strict()
export type FinanceNativeRulesRefusal = z.infer<typeof FinanceNativeRulesRefusalSchema>

export const FinanceNativePolicyEvidenceSchema = z.object({
  inputHash: z.string().regex(/^[a-f0-9]{64}$/), inputHashVersion: z.literal('native-rules-input-v1'),
  rulesVersion: z.enum([FINANCE_NATIVE_RULES_VERSION, FINANCE_NATIVE_RULES_V2_VERSION]),
  country: EuUkCountryCodeSchema,
  effectiveFrom: z.literal(FINANCE_NATIVE_RULES_EFFECTIVE_FROM),
  effectiveThrough: z.enum([FINANCE_NATIVE_RULES_EFFECTIVE_THROUGH, FINANCE_NATIVE_RULES_V2_EFFECTIVE_THROUGH]),
  ruleset: FinanceIssuerRulesetSchema, issuerReference: FinanceIssuerConfigurationSchema.shape.reference,
  context: FinanceNativeRuleContextSchema,
  supplyDate: DateValue, issueDate: DateValue, taxPointDate: DateValue.nullable(), dueDate: DateValue,
  taxTreatment: z.enum(['non_registered_domestic', 'domestic_standard', 'reduced', 'zero', 'exempt',
    'reverse_charge', 'out_of_scope']),
  standardRatePercent: z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$/).nullable(),
  calculation: FinanceDraftPreviewSchema,
  localVat: z.object({ currency: z.enum(['GBP', 'EUR', 'CZK', 'DKK', 'HUF', 'PLN', 'RON', 'SEK']),
    netAmount: FinanceNonnegativeAmountSchema,
    taxAmount: FinanceNonnegativeAmountSchema }).strict().nullable(),
  minimumRetainThrough: DateValue, legalHold: z.boolean(),
  sourceIds: z.array(Text).min(1),
  sourceAccessDate: z.enum([FINANCE_NATIVE_RULE_SOURCE_DATE, FINANCE_NATIVE_RULE_V2_SOURCE_DATE]),
  roundingInterpretation: z.literal('bounded_product_policy_not_universal_statutory_method'),
  mandatoryStatements: z.array(Text).max(20).optional(),
  eInvoicingStatus: FinanceEInvoicing2026StatusSchema.optional(),
  // Rules validation cannot attest to a deployed correction service, retention store or current grants.
  effectAdmission: z.literal('requires_current_service_admission'),
  issueReadiness: z.literal('unavailable'),
  blockers: z.tuple([z.literal('actual_correction_service_required'), z.literal('ledger_authority_retention_admission_required')]),
  legalIssueEventRequired: z.literal('customer_availability_or_transmission'),
}).strict()
export type FinanceNativePolicyEvidence = z.infer<typeof FinanceNativePolicyEvidenceSchema>
export const FinanceNativeIssueRuleResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('refused'), failures: z.array(FinanceNativeRuleFailureSchema).min(1),
    draftPreserved: z.literal(true), issueReadiness: z.literal('unavailable') }).strict(),
  z.object({ status: z.literal('accepted'), evidence: FinanceNativePolicyEvidenceSchema }).strict(),
])
export type FinanceNativeIssueRuleResult = z.infer<typeof FinanceNativeIssueRuleResultSchema>

const CreditState = z.object({ lineId: z.string().min(1).max(100),
  netAmount: FinanceNonnegativeAmountSchema,
  taxComponents: z.array(FinanceTaxComponentAmountSchema).max(10) }).strict()
export const FinanceNativeCorrectionRuleInputSchema = z.object({
  contractVersion: z.literal(1), context: FinanceNativeRuleContextSchema,
  // Immutable original evidence loaded by the ledger, not the current issuer/draft projection.
  original: FinanceNativeIssueRuleInputSchema,
  originalDocument: z.object({ id: Id, revision: z.number().int().positive().safe(),
    number: DocumentNumber, issueDate: DateValue }).strict(),
  correctionCase: z.enum(['agreed_price_reduction', 'increase', 'tax_error', 'bad_debt', 'void', 'other']),
  reason: Text, eventDate: DateValue, awarenessDate: DateValue.optional(), issueDate: DateValue,
  vatStatusUnchanged: z.boolean(),
  refundOrOffsetDate: DateValue.nullable(),
  accountingPeriodEnd: DateValue, vatPeriodEnd: DateValue.nullable(),
  retentionExtensionThrough: DateValue.nullable(), legalHold: z.boolean(),
  priorCredits: z.array(CreditState).min(1).max(1000),
  lines: z.array(z.object({ lineId: z.string().min(1).max(100),
    netAmount: FinanceNonnegativeAmountSchema, quantity: FinanceQuantitySchema }).strict()).min(1).max(1000),
  numbering: z.object({ seriesId: Id, issuerId: Id, policy: FinancePolicyReferenceSchema }).strict(),
}).strict()
export type FinanceNativeCorrectionRuleInput = z.infer<typeof FinanceNativeCorrectionRuleInputSchema>
export const FinanceNativeCorrectionRuleResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('refused'), failures: z.array(FinanceNativeRuleFailureSchema).min(1),
    draftPreserved: z.literal(true), issueReadiness: z.literal('unavailable') }).strict(),
  z.object({ status: z.literal('accepted'), evidence: FinanceNativePolicyEvidenceSchema,
    context: FinanceNativeRuleContextSchema, inputHash: z.string().regex(/^[a-f0-9]{64}$/),
    inputHashVersion: z.literal('native-rules-input-v1'),
    originalDocument: FinanceNativeCorrectionRuleInputSchema.shape.originalDocument,
    correctionPolicy: FinancePolicyReferenceSchema, reason: Text, correctionDate: DateValue, issueDate: DateValue,
    recognition: z.enum(['requires_refund_or_offset', 'requires_recipient_availability_efforts',
      'statutory_credit_note', 'commercial_only']),
    refundOrOffsetDate: DateValue.nullable(),
    minimumRetainThrough: DateValue, legalHold: z.boolean(), taxRecognitionPeriodPending: z.boolean(),
    displayDirection: z.literal('reduction'),
    lines: z.array(FinanceAcceptedLineSchema).min(1).max(1000),
    lineParticulars: z.array(z.object({ lineId: z.string().min(1).max(100), description: Text,
      quantity: FinanceQuantitySchema }).strict()).min(1).max(1000),
    cumulativeCredits: z.array(CreditState).min(1).max(1000),
    netAmount: FinanceNonnegativeAmountSchema, taxAmount: FinanceNonnegativeAmountSchema,
    grossAmount: FinanceNonnegativeAmountSchema,
    creditLocalVat: z.object({ currency: z.enum(['GBP', 'EUR', 'CZK', 'DKK', 'HUF', 'PLN', 'RON', 'SEK']),
      netAmount: FinanceNonnegativeAmountSchema,
      taxAmount: FinanceNonnegativeAmountSchema }).strict().nullable().optional(),
    creditMandatoryStatements: z.array(Text).max(20).optional(),
  }).strict(),
])
export type FinanceNativeCorrectionRuleResult = z.infer<typeof FinanceNativeCorrectionRuleResultSchema>
