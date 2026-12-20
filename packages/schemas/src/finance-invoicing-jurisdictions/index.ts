import { EU_UK_COUNTRY_CODES, type EuUkCountryCode } from '../finance-entities.js'
import { FinanceIssuerRulesetSchema, type FinanceIssuerRuleset } from '../finance-issuer.js'
import type { FinanceCurrency } from '../finance-money.js'
import type { FinanceInvoiceLocale, FinanceIssuerStatutoryDisclosures } from '../finance-invoice-appearance.js'
import { WESTERN_INVOICING_JURISDICTIONS } from './countries-western.js'
import { NORDIC_BALTIC_INVOICING_JURISDICTIONS } from './countries-nordic-baltic.js'
import { CENTRAL_EASTERN_INVOICING_JURISDICTIONS } from './countries-central-eastern.js'
import { SOUTHERN_INVOICING_JURISDICTIONS } from './countries-southern.js'
import {
  FINANCE_NATIVE_RULES_V2_VERSION,
  type FinanceInvoicingJurisdictionSpec,
} from './types.js'

export * from './types.js'

export const FINANCE_INVOICING_JURISDICTION_LIST: readonly FinanceInvoicingJurisdictionSpec[] = Object.freeze([
  ...WESTERN_INVOICING_JURISDICTIONS,
  ...NORDIC_BALTIC_INVOICING_JURISDICTIONS,
  ...CENTRAL_EASTERN_INVOICING_JURISDICTIONS,
  ...SOUTHERN_INVOICING_JURISDICTIONS,
].sort((a, b) => a.countryCode.localeCompare(b.countryCode)))

const byCountry = new Map<EuUkCountryCode, FinanceInvoicingJurisdictionSpec>(
  FINANCE_INVOICING_JURISDICTION_LIST.map(spec => [spec.countryCode, spec]),
)

export const FINANCE_INVOICING_JURISDICTIONS: Readonly<Record<EuUkCountryCode, FinanceInvoicingJurisdictionSpec>> =
  Object.freeze(
    Object.fromEntries(
      EU_UK_COUNTRY_CODES.map(code => {
        const spec = byCountry.get(code)
        if (!spec) throw new Error(`Missing invoicing jurisdiction specification for ${code}`)
        return [code, spec]
      }),
    ) as Record<EuUkCountryCode, FinanceInvoicingJurisdictionSpec>,
  )

export function getFinanceInvoicingJurisdiction(countryCode: string): FinanceInvoicingJurisdictionSpec | null {
  const upper = countryCode.trim().toUpperCase() as EuUkCountryCode
  return byCountry.get(upper) ?? null
}

export function defaultInvoiceLocaleForCountry(countryCode: string | null | undefined): FinanceInvoiceLocale {
  if (!countryCode) return 'en-GB'
  return getFinanceInvoicingJurisdiction(countryCode)?.defaultLocale ?? 'en-GB'
}

export function supportedInvoiceLocalesForCountry(countryCode: string | null | undefined): readonly FinanceInvoiceLocale[] {
  if (!countryCode) return ['en-GB']
  return getFinanceInvoicingJurisdiction(countryCode)?.supportedLocales ?? ['en-GB']
}

const ALL_SUPPORTED_INVOICE_CURRENCIES: readonly FinanceCurrency[] = Object.freeze([
  'GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD', 'PLN', 'HUF', 'RON', 'DKK', 'SEK', 'BGN',
])

const v2Policy = (id: string) => Object.freeze({ id, version: FINANCE_NATIVE_RULES_V2_VERSION })

/**
 * 28 EU27 + UK v2 executable invoice rulesets. Coexist alongside the pinned v1 GB/CZ
 * rulesets so historical v1 documents replay identically while all 28 jurisdictions are supported.
 */
export const FINANCE_NATIVE_EU_UK_ISSUER_RULESETS: readonly FinanceIssuerRuleset[] = Object.freeze(
  FINANCE_INVOICING_JURISDICTION_LIST.map(spec => {
    const slug = spec.countryCode.toLowerCase()
    const requiredIssuerFields: Array<'legal_name' | 'postal_address' | 'registration' | 'tax_registration'> =
      spec.companyRegister.registrationRequiredForCorporate
        ? ['legal_name', 'postal_address', 'registration']
        : ['legal_name', 'postal_address']
    const ruleset = FinanceIssuerRulesetSchema.parse({
      reference: v2Policy(`native-${slug}-eu-uk-invoicing`),
      issuingCountryCode: spec.countryCode,
      supportedCurrencyCodes: [...ALL_SUPPORTED_INVOICE_CURRENCIES],
      taxPolicy: v2Policy(`native-${slug}-vat-eu-uk-2026`),
      roundingPolicy: v2Policy(`native-${slug}-exclusive-concordant-half-up`),
      numberingPolicy: Object.freeze({ id: 'native-issuer-series-no-reuse', version: '2026-11-08.v1' }),
      correctionPolicy: Object.freeze({ id: 'native-linked-credit-concordant-rounding', version: '2026-11-08.v1' }),
      retentionPolicy: v2Policy(`native-${slug}-statutory-retention-2026`),
      requiredIssuerFields,
    })
    Object.freeze(ruleset.supportedCurrencyCodes)
    Object.freeze(ruleset.requiredIssuerFields)
    return ruleset
  }),
)

/**
 * Derive mandatory statutory disclosures that must appear on the rendered invoice
 * for the given jurisdiction, tax treatment, and issuer corporate profile.
 */
export function buildMandatoryStatutoryStatements(input: {
  countryCode: EuUkCountryCode
  taxTreatment: string
  vatStatus: string
  legalForm: string
  disclosures?: FinanceIssuerStatutoryDisclosures | null
  localVatSummary?: { currency: string; netAmount: string; taxAmount: string; fxRateText?: string } | null
}): string[] {
  const spec = FINANCE_INVOICING_JURISDICTIONS[input.countryCode]
  const statements: string[] = []
  const d = input.disclosures ?? null
  if (input.taxTreatment === 'reverse_charge') {
    statements.push(spec.mandatoryMentions.reverseChargeEuB2b)
  } else if (input.taxTreatment === 'zero' && spec.isEuMember) {
    statements.push(spec.mandatoryMentions.intraEuGoodsExempt)
  } else if (input.taxTreatment === 'out_of_scope') {
    statements.push(spec.mandatoryMentions.outsideScopeExport)
  } else if (input.taxTreatment === 'non_registered_domestic' || input.vatStatus === 'non_registered') {
    statements.push(d?.smallBusinessExemptionNotice?.trim() || spec.mandatoryMentions.nonVatRegistered)
  }
  if (input.localVatSummary) {
    const base = `Statutory VAT equivalent (${input.localVatSummary.currency}): Net ${input.localVatSummary.netAmount} ${input.localVatSummary.currency}, VAT ${input.localVatSummary.taxAmount} ${input.localVatSummary.currency}`
    statements.push(input.localVatSummary.fxRateText ? `${base} (${input.localVatSummary.fxRateText})` : base)
  }
  if (d?.placeOfRegistration) {
    statements.push(
      input.countryCode === 'GB'
        ? `Registered in ${d.placeOfRegistration}`
        : `Place of registration: ${d.placeOfRegistration}`,
    )
  }
  if (d?.registerEntry) statements.push(d.registerEntry)
  if (d?.shareCapital) statements.push(`Share capital: ${d.shareCapital}`)
  if (d?.managingDirectors) statements.push(`Directors / Management: ${d.managingDirectors}`)
  if (d?.taxOffice) statements.push(`Tax office: ${d.taxOffice}`)
  if (d?.soleShareholderNotice) statements.push(d.soleShareholderNotice)
  if (d?.fTaxApproved && input.countryCode === 'SE') statements.push('Godkänd för F-skatt')
  if (d?.latePaymentTerms) statements.push(d.latePaymentTerms)
  if (d?.inLiquidation) statements.push('Company in liquidation')
  return statements
}
