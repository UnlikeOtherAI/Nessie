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

/** Whether a domestic B2B VAT invoice may still be a PDF on this day. A phased mandate ends it on its own date. */
export function domesticPdfPermittedOn(spec: FinanceInvoicingJurisdictionSpec, day: string): boolean {
  const { domesticB2bStatus, pdfIssuePermitted: { domesticB2bVat, phasedMandateFrom } } = spec.eInvoicing2026
  return domesticB2bVat && domesticB2bStatus === 'pdf_permitted_with_consent'
    && (phasedMandateFrom === undefined || day < phasedMandateFrom)
}

export function defaultInvoiceLocaleForCountry(countryCode: string | null | undefined): FinanceInvoiceLocale {
  if (!countryCode) return 'en-GB'
  return getFinanceInvoicingJurisdiction(countryCode)?.defaultLocale ?? 'en-GB'
}

export function supportedInvoiceLocalesForCountry(
  countryCode: string | null | undefined,
): readonly FinanceInvoiceLocale[] {
  if (!countryCode) return ['en-GB']
  return getFinanceInvoicingJurisdiction(countryCode)?.supportedLocales ?? ['en-GB']
}

/**
 * Return all statutory reduced rates active on the given supply/issue date
 * (scoping dated goods-only rates such as AT 4.9% food from 2026-07-01).
 */
export function activeReducedVatRatesForJurisdiction(
  spec: FinanceInvoicingJurisdictionSpec,
  effectiveDate: string,
  supplyKind?: 'goods' | 'services' | 'other',
): readonly string[] {
  const rates = new Set<string>(spec.vat.reducedRatePercents)
  for (const dated of spec.vat.datedReducedRates ?? []) {
    if (effectiveDate >= dated.effectiveFrom
      && (!dated.supplyKinds || (supplyKind !== undefined && supplyKind !== 'other' && dated.supplyKinds.includes(supplyKind)))) {
      rates.add(dated.ratePercent)
    }
  }
  return [...rates]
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

const clampStatement = (value: string, maxLen = 480): string =>
  value.length <= maxLen ? value : `${value.slice(0, maxLen - 1)}…`

/**
 * Derive mandatory statutory disclosures that must appear on the rendered invoice or credit note
 * for the given jurisdiction, verified supply context, and issuer corporate profile.
 */
export function buildMandatoryStatutoryStatements(input: {
  countryCode: EuUkCountryCode
  taxTreatment: string
  vatStatus: string
  legalForm: string
  supplyContext?: 'domestic_standard' | 'domestic_reduced' | 'domestic_zero' | 'intra_eu_goods' | 'export_goods' | 'reverse_charge' | 'out_of_scope' | 'non_registered'
  disclosures?: FinanceIssuerStatutoryDisclosures | null
  localVatSummary?: {
    currency: string; netAmount: string; taxAmount: string; fxRateText?: string; isCreditNote?: boolean
  } | null
}): string[] {
  const spec = FINANCE_INVOICING_JURISDICTIONS[input.countryCode]
  const statements: string[] = []
  const d = input.disclosures ?? null
  if (input.taxTreatment === 'reverse_charge' || input.supplyContext === 'reverse_charge') {
    statements.push(spec.mandatoryMentions.reverseChargeEuB2b)
  } else if (input.supplyContext === 'intra_eu_goods') {
    statements.push(spec.mandatoryMentions.intraEuGoodsExempt)
  } else if (input.supplyContext === 'export_goods') {
    statements.push(spec.mandatoryMentions.nonEuGoodsExport ?? 'Zero-rated export of goods outside the VAT territory (Art. 146 Directive 2006/112/EC)')
  } else if (input.supplyContext === 'domestic_zero') {
    statements.push('Zero-rated domestic supply (0% VAT)')
  } else if (input.taxTreatment === 'out_of_scope' || input.supplyContext === 'out_of_scope') {
    statements.push(spec.mandatoryMentions.outsideScopeExport)
  } else if (input.taxTreatment === 'non_registered_domestic' || input.vatStatus === 'non_registered') {
    statements.push(d?.smallBusinessExemptionNotice?.trim() || spec.mandatoryMentions.nonVatRegistered)
  }
  if (input.localVatSummary) {
    const label = input.localVatSummary.isCreditNote
      ? `Credit note statutory VAT adjustment (${input.localVatSummary.currency})`
      : `Statutory VAT equivalent (${input.localVatSummary.currency})`
    const base = `${label}: Net ${input.localVatSummary.netAmount} ${input.localVatSummary.currency}, VAT ${input.localVatSummary.taxAmount} ${input.localVatSummary.currency}`
    const full = input.localVatSummary.fxRateText ? `${base} (${input.localVatSummary.fxRateText})` : base
    statements.push(clampStatement(full, 480))
  }
  if (d?.placeOfRegistration) {
    statements.push(clampStatement(
      input.countryCode === 'GB'
        ? `Registered in ${d.placeOfRegistration}`
        : `Place of registration: ${d.placeOfRegistration}`,
    ))
  }
  if (d?.registerEntry) statements.push(clampStatement(d.registerEntry))
  if (d?.shareCapital) statements.push(clampStatement(`Share capital: ${d.shareCapital}`))
  if (d?.managingDirectors) statements.push(clampStatement(`Directors / Management: ${d.managingDirectors}`))
  if (d?.taxOffice) statements.push(clampStatement(`Tax office: ${d.taxOffice}`))
  if (d?.soleShareholderNotice) statements.push(clampStatement(d.soleShareholderNotice))
  if (d?.fTaxApproved && input.countryCode === 'SE') statements.push('Godkänd för F-skatt')
  if (d?.latePaymentTerms) statements.push(clampStatement(d.latePaymentTerms))
  if (d?.inLiquidation) statements.push('Company in liquidation')
  return statements
}
