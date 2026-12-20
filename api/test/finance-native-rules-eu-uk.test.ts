import test from 'node:test'
import assert from 'node:assert/strict'
import { EU_UK_COUNTRY_CODES, type EuUkCountryCode } from '@nessie/schemas/finance-entities'
import {
  FINANCE_INVOICING_JURISDICTIONS,
  FINANCE_INVOICING_JURISDICTION_LIST,
  FINANCE_NATIVE_EU_UK_ISSUER_RULESETS,
} from '@nessie/schemas/finance-invoicing-jurisdictions'
import {
  FinanceNativeIssueRuleResultSchema,
  FinanceNativeCorrectionRuleResultSchema,
  type FinanceNativeIssueRuleInput,
  type FinanceNativeCorrectionRuleInput,
} from '@nessie/schemas/finance-native-rules'
import { FINANCE_MONEY_POLICY_VERSION, type FinanceCurrency } from '@nessie/schemas/finance-money'
import { calculateFinanceInvoice } from '../src/services/finance-money/invoice.js'
import {
  evaluateFinanceNativeIssueRules,
  evaluateFinanceNativeCorrectionRules,
} from '../src/services/finance-native-rules/index.js'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const entered = <T>(value: T) => ({ value, source: { kind: 'entered' as const } })

function euUkFixture(
  country: EuUkCountryCode,
  options: {
    vat?: boolean
    ratePercent?: string
    currency?: FinanceCurrency
    debtorCountry?: string
    placeOfSupply?: string
    taxTreatment?: FinanceNativeIssueRuleInput['facts']['taxTreatment']
    recipientVatId?: string | null
    localTaxFx?: FinanceNativeIssueRuleInput['facts']['localTaxFx']
    legalForm?: FinanceNativeIssueRuleInput['facts']['legalForm']
    statutoryDisclosures?: FinanceNativeIssueRuleInput['facts']['statutoryDisclosures']
  } = {},
): FinanceNativeIssueRuleInput {
  const spec = FINANCE_INVOICING_JURISDICTIONS[country]
  const rule = FINANCE_NATIVE_EU_UK_ISSUER_RULESETS.find(item => item.issuingCountryCode === country)
  assert.ok(rule, `Expected v2 ruleset for ${country}`)
  const vat = options.vat ?? true
  const currency = options.currency ?? spec.currency
  const taxTreatment = options.taxTreatment ?? (vat ? 'domestic_standard' : 'non_registered_domestic')
  const debtorCountry = options.debtorCountry ?? country
  const placeOfSupply = options.placeOfSupply ?? debtorCountry
  const chargeTax = taxTreatment === 'domestic_standard' || taxTreatment === 'reduced'
  const ratePercent = options.ratePercent ?? spec.vat.standardRatePercent

  const reference = {
    organizationId: id(1), teamId: id(2), provider: 'deepcrm' as const,
    authorityBindingId: id(3), nativeObjectId: 'business', nativeRecordId: 'synthetic-debtor',
  }
  const draft: FinanceNativeIssueRuleInput['draft'] = {
    schemaVersion: 1,
    billTo: {
      role: 'business',
      reference,
      commercial: {
        legalName: entered('Test Debtor Business'),
        address: {
          lines: [entered('2 Client Street')],
          locality: entered('Client City'),
          postalCode: entered('10000'),
          countryCode: entered(debtorCountry),
        },
      },
    },
    serviceLocation: null, deliveryContact: null, payer: null, issuerIntent: {},
    currency: entered(currency),
    issueDate: entered('2026-12-20'),
    dueDate: entered('2027-01-03'),
    terms: entered('Payment due within 14 days'),
    lines: [{
      lineId: 'svc-1',
      description: entered('Software engineering services'),
      quantity: entered('10'),
      unitPrice: entered('100.00'),
      discountPercent: entered('0'),
      tax: entered(chargeTax
        ? { mode: 'exclusive' as const, components: [{ componentId: 'vat', ratePercent }] }
        : { mode: 'none' as const }),
    }],
    evidence: [],
  }

  const legalForm = options.legalForm ?? (
    country === 'GB' ? 'uk_private_limited'
      : country === 'CZ' ? 'cz_sro'
        : 'eu_private_limited'
  )
  const reqFields = new Set(spec.companyRegister.requiredCorporateStatutoryFields)
  const disclosures: NonNullable<FinanceNativeIssueRuleInput['facts']['statutoryDisclosures']> = {
    ...(reqFields.has('place_of_registration') ? { placeOfRegistration: country === 'GB' ? 'England and Wales' : spec.countryName } : {}),
    ...(reqFields.has('register_entry') ? { registerEntry: `${spec.companyRegister.registrationLabel}, Entry 12345` } : {}),
    ...(reqFields.has('managing_directors') ? { managingDirectors: 'Jane Doe' } : {}),
    ...(reqFields.has('share_capital') ? { shareCapital: `10,000 ${spec.currency}` } : {}),
    ...(reqFields.has('late_payment_terms') ? { latePaymentTerms: 'Penalties 3x legal rate + EUR 40 recovery fee' } : {}),
    ...(reqFields.has('tax_office') ? { taxOffice: 'DOY A Athens' } : {}),
    ...(country === 'SE' ? { fTaxApproved: true } : {}),
    ...(options.statutoryDisclosures ?? {}),
  }

  return {
    contractVersion: 1,
    context: { organizationId: id(1), teamId: id(2), operationId: id(4), actor: { type: 'user', id: id(5) } },
    issuer: {
      schemaVersion: 1,
      reference: { organizationId: id(1), teamId: id(2), issuerId: id(6), configurationVersion: 1 },
      business: {
        legalName: `UnlikeOtherAI ${country} Entity`,
        postalAddress: {
          lines: ['1 Business Way'],
          locality: 'Capital City',
          postalCode: '10001',
          countryCode: country,
        },
        registrations: [{
          scheme: spec.companyRegister.registrationScheme,
          value: spec.companyRegister.registrationExample,
        }],
        taxRegistrations: vat ? [{
          scheme: spec.vat.vatScheme,
          value: spec.vat.vatExample,
        }] : [],
      },
      issuingCountryCode: country,
      defaultCurrencyCode: spec.currency,
      ruleset: rule.reference,
      retentionPolicy: rule.retentionPolicy,
    },
    draft,
    calculation: calculateFinanceInvoice({
      policyVersion: FINANCE_MONEY_POLICY_VERSION,
      currency,
      lines: draft.lines.map(line => ({
        lineId: line.lineId,
        quantity: line.quantity.value,
        unitPrice: line.unitPrice.value,
        discountPercent: line.discountPercent.value,
        tax: line.tax.value,
      })),
    }),
    facts: {
      legalForm,
      issuerEstablishedCountryCode: country,
      debtorEstablishedCountryCode: debtorCountry,
      placeOfSupplyCountryCode: placeOfSupply,
      territory: country === 'GB' ? 'great_britain' : country === 'CZ' ? 'czech_republic' : 'eu_mainland',
      recipientKind: 'business',
      supplyKind: 'services',
      supplyStatus: 'completed',
      regime: 'ordinary',
      discountTreatment: 'none',
      earlierPaymentOrInvoice: false,
      supplyDate: '2026-12-20',
      taxPointDate: chargeTax ? '2026-12-20' : null,
      ukTaxPointBasis: country === 'GB' && chargeTax
        ? { method: 'invoice_within_14_days', validFrom: '2026-01-01', validThrough: null, evidenceReference: id(9) }
        : null,
      taxTreatment,
      vatStatus: vat ? 'registered' : 'non_registered',
      vatStatusValidFrom: '2026-01-01',
      vatStatusValidThrough: null,
      issuerContact: 'billing@unlikeotherai.invalid',
      czechRegisterEntry: country === 'CZ' ? 'Městský soud v Praze, oddíl C, vložka 12345' : null,
      statutoryDisclosures: disclosures,
      recipientTaxIdentifier: options.recipientVatId
        ? { status: 'allocated', value: options.recipientVatId }
        : { status: 'not_allocated' },
      dueDateBasis: 'agreed_date',
      electronicRecipientAgreement: true,
      plannedAvailabilityDate: '2026-12-20',
      accountingPeriodEnd: '2026-12-31',
      vatPeriodEnd: vat ? '2026-12-31' : null,
      retentionExtensionThrough: null,
      legalHold: false,
      accountingResponsibilityReference: country === 'CZ' ? id(10) : null,
      localTaxFx: options.localTaxFx ?? null,
    },
  }
}

test('all 28 EU27 + UK jurisdictions are registered with verified 2026 rates, currencies, and retention floors', () => {
  assert.equal(FINANCE_INVOICING_JURISDICTION_LIST.length, 28)
  assert.equal(FINANCE_NATIVE_EU_UK_ISSUER_RULESETS.length, 28)
  for (const code of EU_UK_COUNTRY_CODES) {
    assert.ok(FINANCE_INVOICING_JURISDICTIONS[code], `Missing spec for ${code}`)
  }
  // 2026 verified legislative anchors:
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.BG.currency, 'EUR', 'Bulgaria adopted EUR on 2026-01-01')
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.EE.vat.standardRatePercent, '24')
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.FI.vat.standardRatePercent, '25.5')
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.SK.vat.standardRatePercent, '23')
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.RO.vat.standardRatePercent, '21')
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.DE.retention.vatYears, 8, 'Germany BEG IV 8-year invoice retention')
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.BE.retention.vatYears, 7, 'Belgium 7-year VAT retention')
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.BE.eInvoicing2026.domesticB2bStatus, 'mandatory_structured_network')
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.PL.eInvoicing2026.domesticB2bStatus, 'mandatory_clearance_gateway')
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.GB.eInvoicing2026.domesticB2bStatus, 'pdf_permitted_with_consent')
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.CZ.eInvoicing2026.domesticB2bStatus, 'pdf_permitted_with_consent')
})

test('domestic standard VAT invoice is accepted across all 28 EU27 + UK jurisdictions', () => {
  for (const code of EU_UK_COUNTRY_CODES) {
    const input = euUkFixture(code)
    const result = FinanceNativeIssueRuleResultSchema.parse(evaluateFinanceNativeIssueRules(input))
    assert.equal(result.outcome, 'accepted', `Expected ${code} domestic standard VAT to pass, got: ${JSON.stringify(result)}`)
    if (result.outcome !== 'accepted') continue
    assert.equal(result.policyEvidence.issuingCountryCode, code)
    assert.equal(result.policyEvidence.eInvoicingStatus,
      FINANCE_INVOICING_JURISDICTIONS[code].eInvoicing2026.domesticB2bStatus)
  }
})

test('reduced VAT rates are validated strictly against each jurisdiction 2026 statutory rates', () => {
  const czReduced = evaluateFinanceNativeIssueRules(euUkFixture('CZ', { taxTreatment: 'reduced', ratePercent: '12' }))
  assert.equal(czReduced.outcome, 'accepted')

  const fiReduced = evaluateFinanceNativeIssueRules(euUkFixture('FI', { taxTreatment: 'reduced', ratePercent: '13.5' }))
  assert.equal(fiReduced.outcome, 'accepted')

  const deInvalid = evaluateFinanceNativeIssueRules(euUkFixture('DE', { taxTreatment: 'reduced', ratePercent: '12' }))
  assert.equal(deInvalid.outcome, 'refused')
  if (deInvalid.outcome === 'refused') {
    assert.ok(deInvalid.reasons.some(r => r.code === 'vat_rate_unsupported'))
  }
})

test('non-VAT-registered businesses issue zero-tax invoices with statutory exemption notices and cannot charge VAT', () => {
  const ukSmall = evaluateFinanceNativeIssueRules(euUkFixture('GB', { vat: false, taxTreatment: 'non_registered_domestic' }))
  assert.equal(ukSmall.outcome, 'accepted')
  if (ukSmall.outcome === 'accepted') {
    assert.ok(ukSmall.policyEvidence.mandatoryStatements?.some(s => s.includes('Not VAT registered')))
  }

  const czSmallChargingVat = evaluateFinanceNativeIssueRules(euUkFixture('CZ', {
    vat: false,
    taxTreatment: 'domestic_standard',
    ratePercent: '21',
  }))
  assert.equal(czSmallChargingVat.outcome, 'refused')
})

test('intra-EU B2B reverse charge requires valid EU buyer VAT ID and emits statutory reverse-charge mention', () => {
  const czToDe = evaluateFinanceNativeIssueRules(euUkFixture('CZ', {
    debtorCountry: 'DE',
    placeOfSupply: 'DE',
    taxTreatment: 'reverse_charge',
    currency: 'EUR',
    recipientVatId: 'DE123456789',
  }))
  assert.equal(czToDe.outcome, 'accepted')
  if (czToDe.outcome === 'accepted') {
    assert.ok(czToDe.policyEvidence.mandatoryStatements?.some(s => s.includes('Daň odvede zákazník')))
  }

  // Missing buyer VAT ID must be refused
  const missingVat = evaluateFinanceNativeIssueRules(euUkFixture('CZ', {
    debtorCountry: 'DE',
    placeOfSupply: 'DE',
    taxTreatment: 'reverse_charge',
    recipientVatId: null,
  }))
  assert.equal(missingVat.outcome, 'refused')
  if (missingVat.outcome === 'refused') {
    assert.ok(missingVat.reasons.some(r => r.code === 'recipient_vat_id_required'))
  }

  // UK issuer cannot use intra-EU reverse charge (UK left EU VAT area)
  const ukReverse = evaluateFinanceNativeIssueRules(euUkFixture('GB', {
    debtorCountry: 'DE',
    placeOfSupply: 'DE',
    taxTreatment: 'reverse_charge',
    recipientVatId: 'DE123456789',
  }))
  assert.equal(ukReverse.outcome, 'refused')
})

test('UK to EU/US outside-scope exports are accepted with outside-scope statutory mention', () => {
  const ukToUs = evaluateFinanceNativeIssueRules(euUkFixture('GB', {
    debtorCountry: 'US',
    placeOfSupply: 'US',
    taxTreatment: 'out_of_scope',
    currency: 'USD',
  }))
  assert.equal(ukToUs.outcome, 'accepted')
  if (ukToUs.outcome === 'accepted') {
    assert.ok(ukToUs.policyEvidence.mandatoryStatements?.some(s => s.includes('Outside the scope of UK VAT')))
  }
})

test('foreign-currency domestic VAT requires statutory localTaxFx and computes exact BigInt half-up equivalents', () => {
  // UnlikeOtherAI CZ billing a Czech business in EUR with 21% CZ VAT requires CZK statutory FX
  const missingFx = evaluateFinanceNativeIssueRules(euUkFixture('CZ', {
    currency: 'EUR',
    taxTreatment: 'domestic_standard',
    ratePercent: '21',
    localTaxFx: null,
  }))
  assert.equal(missingFx.outcome, 'refused')
  if (missingFx.outcome === 'refused') {
    assert.ok(missingFx.reasons.some(r => r.code === 'foreign_currency_vat_fx_required'))
  }

  const withFx = evaluateFinanceNativeIssueRules(euUkFixture('CZ', {
    currency: 'EUR',
    taxTreatment: 'domestic_standard',
    ratePercent: '21',
    localTaxFx: {
      sourceCurrency: 'EUR',
      targetCurrency: 'CZK',
      rate: '25.125',
      rateDate: '2026-12-20',
      rateSource: 'CNB daily fixing',
    },
  }))
  assert.equal(withFx.outcome, 'accepted')
  if (withFx.outcome === 'accepted') {
    const stmt = withFx.policyEvidence.mandatoryStatements?.find(s => s.includes('Statutory VAT equivalent (CZK)'))
    assert.ok(stmt, 'Expected CZK statutory VAT equivalent statement')
    assert.ok(stmt.includes('25125.00 CZK'), `Unexpected net conversion: ${stmt}`)
    assert.ok(stmt.includes('5276.25 CZK'), `Unexpected VAT conversion: ${stmt}`)
  }
})

test('statutory corporate disclosures are enforced per country (UK place of registration, DE directors, SE F-skatt)', () => {
  const ukNoPlace = evaluateFinanceNativeIssueRules(euUkFixture('GB', {
    statutoryDisclosures: { placeOfRegistration: null },
  }))
  assert.equal(ukNoPlace.outcome, 'refused')
  if (ukNoPlace.outcome === 'refused') {
    assert.ok(ukNoPlace.reasons.some(r => r.code === 'place_of_registration_required'))
  }

  const deNoDirectors = evaluateFinanceNativeIssueRules(euUkFixture('DE', {
    statutoryDisclosures: { managingDirectors: null },
  }))
  assert.equal(deNoDirectors.outcome, 'refused')
  if (deNoDirectors.outcome === 'refused') {
    assert.ok(deNoDirectors.reasons.some(r => r.code === 'managing_directors_required'))
  }

  const seAccepted = evaluateFinanceNativeIssueRules(euUkFixture('SE'))
  assert.equal(seAccepted.outcome, 'accepted')
  if (seAccepted.outcome === 'accepted') {
    assert.ok(seAccepted.policyEvidence.mandatoryStatements?.includes('Godkänd för F-skatt'))
  }
})

test('v2 linked credit notes work across EU27 + UK jurisdictions and preserve statutory retention', () => {
  const original = euUkFixture('DE')
  const originalEvaluated = evaluateFinanceNativeIssueRules(original)
  assert.equal(originalEvaluated.outcome, 'accepted')
  const creditInput: FinanceNativeCorrectionRuleInput = {
    contractVersion: 1,
    context: original.context,
    original,
    originalInvoiceNumber: 'DE-2026-0001',
    priorCredits: [],
    credit: {
      issueDate: '2026-12-21',
      reason: 'Agreed partial discount',
      lines: [{ lineId: 'svc-1', quantity: '2', netAmount: '200.00' }],
    },
    facts: {
      correctionCase: 'agreed_price_reduction',
      eventDate: '2026-12-21',
      vatStatusUnchanged: true,
      refundOrOffsetDate: null,
      accountingPeriodEnd: '2026-12-31',
      vatPeriodEnd: '2026-12-31',
      retentionExtensionThrough: null,
      legalHold: false,
    },
  }
  const result = FinanceNativeCorrectionRuleResultSchema.parse(evaluateFinanceNativeCorrectionRules(creditInput))
  assert.equal(result.outcome, 'accepted')
  if (result.outcome === 'accepted') {
    assert.equal(result.calculation.netAmount, '200.00')
    assert.equal(result.calculation.taxAmount, '38.00')
    assert.equal(result.calculation.grossAmount, '238.00')
    assert.equal(result.policyEvidence.minimumRetainThrough, '2034-12-31', 'DE 8-year retention from end of 2026')
  }
})
