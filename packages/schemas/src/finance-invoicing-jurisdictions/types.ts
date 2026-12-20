import { z } from 'zod'
import { EU_UK_COUNTRY_CODES, type EuUkCountryCode } from '../finance-entities.js'
import type { FinanceCurrency } from '../finance-money.js'
import type { FinanceInvoiceLocale } from '../finance-invoice-appearance.js'

/** V2 multi-country EU27 + UK invoicing ruleset version (coexists with historical v1 GB/CZ rulesets). */
export const FINANCE_NATIVE_RULES_V2_VERSION = '2026-12-20.v2' as const
export const FINANCE_NATIVE_RULES_V2_EFFECTIVE_FROM = '2026-01-01' as const
export const FINANCE_NATIVE_RULES_V2_EFFECTIVE_THROUGH = '2027-12-31' as const
export const FINANCE_NATIVE_RULE_V2_SOURCE_DATE = '2026-12-20' as const

export const FinanceEInvoicing2026StatusSchema = z.enum([
  'pdf_permitted_with_consent',
  'mandatory_structured_network',
  'mandatory_clearance_gateway',
  'phased_2026_mandatory',
  'real_time_reporting_mandatory',
])
export type FinanceEInvoicing2026Status = z.infer<typeof FinanceEInvoicing2026StatusSchema>

export const FinanceStatutoryFieldKeySchema = z.enum([
  'register_entry',
  'place_of_registration',
  'managing_directors',
  'share_capital',
  'late_payment_terms',
  'f_tax_status',
  'tax_office',
  'sole_shareholder_notice',
  'accounting_responsibility_reference',
])
export type FinanceStatutoryFieldKey = z.infer<typeof FinanceStatutoryFieldKeySchema>

export const FinanceInvoicingLegalFormSchema = z.enum([
  'uk_private_limited',
  'uk_plc',
  'uk_llp',
  'uk_sole_trader',
  'cz_sro',
  'cz_as',
  'cz_osvc',
  'eu_private_limited',
  'eu_public_limited',
  'eu_partnership',
  'eu_sole_trader',
  'eu_branch',
  'other',
])
export type FinanceInvoicingLegalForm = z.infer<typeof FinanceInvoicingLegalFormSchema>

export const FinanceInvoicingTerritorySchema = z.enum([
  'great_britain',
  'northern_ireland',
  'czech_republic',
  'eu_mainland',
  'other',
])
export type FinanceInvoicingTerritory = z.infer<typeof FinanceInvoicingTerritorySchema>

export type FinanceStatutorySource = {
  readonly id: string
  readonly url: string
  readonly citation: string
  readonly effectiveFrom: string
}

export type FinanceDomesticIssueDeadline =
  | { readonly kind: 'immediate' }
  | { readonly kind: 'calendar_days'; readonly days: number; readonly anchor: 'supply_date' | 'tax_point' }
  | { readonly kind: 'working_days'; readonly days: number; readonly anchor: 'supply_date' }
  | { readonly kind: 'calendar_months'; readonly months: number; readonly anchor: 'supply_date' }
  | { readonly kind: 'follow_month_day'; readonly day: number }
  | { readonly kind: 'prompt_or_follow_month_15' }

export type FinanceDatedReducedRate = {
  readonly ratePercent: string
  readonly effectiveFrom: string
  readonly supplyKinds?: readonly ('goods' | 'services')[]
  readonly note: string
}

export type FinanceInvoicingJurisdictionSpec = {
  readonly countryCode: EuUkCountryCode
  readonly countryName: string
  readonly isEuMember: boolean
  readonly currency: FinanceCurrency
  readonly defaultLocale: FinanceInvoiceLocale
  readonly supportedLocales: readonly FinanceInvoiceLocale[]
  readonly defaultTerritory: FinanceInvoicingTerritory
  readonly allowedTerritories: readonly FinanceInvoicingTerritory[]
  readonly legalForms: readonly FinanceInvoicingLegalForm[]
  readonly corporateLegalForms: readonly FinanceInvoicingLegalForm[]
  readonly vat: {
    readonly euVatPrefix: string
    readonly vatScheme: string
    readonly domesticTaxIdScheme: string | null
    readonly standardRatePercent: string
    readonly reducedRatePercents: readonly string[]
    readonly datedReducedRates?: readonly FinanceDatedReducedRate[]
    readonly zeroRatePermitted: boolean
    readonly vatPattern: string
    readonly vatExample: string
    readonly fxMethod: 'ecb' | 'cnb_daily' | 'hmrc_period' | 'market_selling' | 'national_central_bank'
    readonly fxSourceLabel: string
    readonly requireLocalCurrencyVatOnForeignInvoice: boolean
    readonly domesticBuyerVatRequiredAboveGross?: number
  }
  readonly companyRegister: {
    readonly registrationScheme: string
    readonly registrationLabel: string
    readonly registrationPattern: string
    readonly registrationExample: string
    readonly registrationRequiredForCorporate: boolean
    readonly soleTraderRegisterRequired?: boolean
    readonly postalCodeOptional?: boolean
    readonly requiredCorporateStatutoryFields: readonly FinanceStatutoryFieldKey[]
    readonly recommendedStatutoryFields: readonly FinanceStatutoryFieldKey[]
  }
  readonly issueDeadline: {
    readonly domesticB2b: FinanceDomesticIssueDeadline
    readonly intraEuFollowMonthDay: number | null
    readonly ruleSummary: string
  }
  readonly retention: {
    readonly accountingYears: number
    readonly privateCompanyAccountingYears?: number
    readonly accountingAnchor?: 'accounting_period_end' | 'issue_date'
    readonly vatYears: number
    readonly vatAnchor?: 'vat_period_end' | 'issue_date' | 'calendar_year_end'
    readonly vatCorrectionWindowYears?: number
    readonly statutoryBasis: string
  }
  readonly eInvoicing2026: {
    readonly domesticB2bStatus: FinanceEInvoicing2026Status
    readonly systemName: string
    readonly effectiveNote: string
    readonly statutoryNotice: string
    /**
     * Whether standalone PDF issuance (with recipient consent) satisfies 2026 statutory issuance rules
     * without an unconnected national structured clearance/reporting gateway.
     */
    readonly pdfIssuePermitted: {
      readonly domesticB2bVat: boolean
      readonly domesticB2bNonVat: boolean
      readonly crossBorderB2b: boolean
      /** Optional ISO date on or after which domesticB2bVat requires a structured PA/gateway unless exempted. */
      readonly phasedMandateFrom?: string
      /** Optional ISO date on or after which domesticB2bNonVat requires a structured PA/gateway. */
      readonly nonVatPhasedMandateFrom?: string
      /** Optional ISO date on or after which cross-border B2B VAT requires phased e-reporting / structured gateway. */
      readonly crossBorderPhasedMandateFrom?: string
      /** Optional ISO date on or after which cross-border B2B non-VAT micro/SME requires phased e-reporting. */
      readonly crossBorderNonVatPhasedMandateFrom?: string
    }
    /** Bulgaria VAT Act Art. 114(1) requires strictly 10-digit sequential numeric invoice numbers. */
    readonly requiresTenDigitNumericNumber?: boolean
  }
  readonly mandatoryMentions: {
    readonly reverseChargeEuB2b: string
    readonly intraEuGoodsExempt: string
    readonly nonEuGoodsExport?: string
    readonly nonVatRegistered: string
    readonly outsideScopeExport: string
    readonly creditNoteTitle: string
  }
  readonly statutorySources: readonly FinanceStatutorySource[]
}

export const EU_MEMBER_COUNTRY_CODES: readonly EuUkCountryCode[] = Object.freeze(
  EU_UK_COUNTRY_CODES.filter((code): code is EuUkCountryCode => code !== 'GB'),
)

export function isEuMemberCountry(code: string): boolean {
  return (EU_MEMBER_COUNTRY_CODES as readonly string[]).includes(code)
}
