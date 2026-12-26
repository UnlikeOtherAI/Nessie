import test from 'node:test'
import assert from 'node:assert/strict'
import { EU_UK_COUNTRY_CODES, type EuUkCountryCode } from '@nessie/schemas/finance-entities'
import {
  FINANCE_INVOICING_JURISDICTIONS,
  FINANCE_INVOICING_JURISDICTION_LIST,
  FINANCE_NATIVE_EU_UK_ISSUER_RULESETS,
} from '@nessie/schemas/finance-invoicing-jurisdictions'
import {
  FINANCE_NATIVE_NUMBERING_POLICY,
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

type FixtureOpts = {
  vat?: boolean
  vatStatus?: FinanceNativeIssueRuleInput['facts']['vatStatus']
  ratePercent?: string
  currency?: FinanceCurrency
  unitPrice?: string
  debtorCountry?: string
  placeOfSupply?: string
  serviceLocationCountry?: string
  supplyKind?: 'goods' | 'services'
  territory?: FinanceNativeIssueRuleInput['facts']['territory']
  supplyDate?: string
  issueDate?: string
  dueDate?: string
  taxTreatment?: FinanceNativeIssueRuleInput['facts']['taxTreatment']
  issuerVatId?: string
  recipientVatId?: string | null
  localTaxFx?: FinanceNativeIssueRuleInput['facts']['localTaxFx']
  legalForm?: FinanceNativeIssueRuleInput['facts']['legalForm']
  statutoryDisclosures?: FinanceNativeIssueRuleInput['facts']['statutoryDisclosures']
  czechRegisterEntry?: string | null
  omitPostalCode?: boolean
  accountingPeriodEnd?: string
  vatPeriodEnd?: string | null
}

function euUkFixture(country: EuUkCountryCode, options: FixtureOpts = {}): FinanceNativeIssueRuleInput {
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
  const supplyDate = options.supplyDate ?? '2026-06-15'
  const issueDate = options.issueDate ?? supplyDate
  const dueDate = options.dueDate ?? '2026-06-30'

  const reference = {
    organizationId: id(1), teamId: id(2), provider: 'deepcrm' as const,
    authorityBindingId: id(3), nativeObjectId: 'business', nativeRecordId: 'synthetic-debtor',
  }
  const recipientAddress: NonNullable<FinanceNativeIssueRuleInput['draft']['billTo']['commercial']['address']> = {
    lines: [entered('2 Client Street')],
    locality: entered('Client City'),
    ...(options.omitPostalCode ? {} : { postalCode: entered('10000') }),
    countryCode: entered(debtorCountry),
  }
  const draft: FinanceNativeIssueRuleInput['draft'] = {
    schemaVersion: 1,
    billTo: {
      role: 'business',
      reference,
      commercial: {
        legalName: entered('Test Debtor Business'),
        address: recipientAddress,
        ...(options.recipientVatId ? { taxIdentifier: entered(options.recipientVatId) } : {}),
      },
    },
    serviceLocation: options.serviceLocationCountry ? {
      address: { lines: [entered('Delivery Warehouse 1')], locality: entered('Destination City'), postalCode: entered('20000'), countryCode: entered(options.serviceLocationCountry) },
    } : null, deliveryContact: null, payer: null, issuerIntent: {},
    currency: entered(currency),
    issueDate: entered(issueDate),
    dueDate: entered(dueDate),
    terms: entered('Payment due within 14 days'),
    lines: [{
      lineId: 'svc-1',
      description: entered('Software engineering services'),
      quantity: entered('10'),
      unitPrice: entered(options.unitPrice ?? '100.00'),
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
  const vatStatus = options.vatStatus ?? (vat ? 'registered' : 'non_registered')
  const taxPointDate = chargeTax ? (country === 'GB' ? issueDate : supplyDate) : null
  const czechEntry = options.czechRegisterEntry !== undefined
    ? options.czechRegisterEntry
    : (country === 'CZ' ? 'Městský soud v Praze, oddíl C, vložka 12345' : null)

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
          ...(options.omitPostalCode ? {} : { postalCode: '10001' }),
          countryCode: country,
        },
        registrations: [{
          scheme: spec.companyRegister.registrationScheme,
          value: spec.companyRegister.registrationExample,
        }],
        taxRegistrations: vat ? [{
          scheme: spec.vat.vatScheme,
          value: options.issuerVatId ?? spec.vat.vatExample,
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
      territory: options.territory ?? spec.defaultTerritory,
      recipientKind: 'business',
      supplyKind: options.supplyKind ?? 'services',
      supplyStatus: 'completed',
      regime: 'ordinary',
      discountTreatment: 'none',
      earlierPaymentOrInvoice: false,
      supplyDate,
      taxPointDate,
      ukTaxPointBasis: country === 'GB' && chargeTax
        ? { method: 'invoice_within_14_days', validFrom: '2026-01-01', validThrough: null, evidenceReference: id(9) }
        : null,
      taxTreatment,
      vatStatus,
      vatStatusValidFrom: '2026-01-01',
      vatStatusValidThrough: null,
      issuerContact: 'billing@unlikeotherai.invalid',
      czechRegisterEntry: czechEntry,
      statutoryDisclosures: disclosures,
      recipientTaxIdentifier: options.recipientVatId
        ? { status: 'allocated', value: options.recipientVatId }
        : { status: 'not_allocated' },
      dueDateBasis: 'agreed_date',
      electronicRecipientAgreement: true,
      plannedAvailabilityDate: issueDate,
      accountingPeriodEnd: options.accountingPeriodEnd ?? '2026-12-31',
      vatPeriodEnd: options.vatPeriodEnd !== undefined ? options.vatPeriodEnd : (vatStatus === 'registered' ? '2026-06-30' : null),
      retentionExtensionThrough: null,
      legalHold: false,
      accountingResponsibilityReference: country === 'CZ' ? id(10) : null,
      localTaxFx: options.localTaxFx ?? null,
    },
    numbering: { seriesId: id(7), issuerId: id(6), policy: FINANCE_NATIVE_NUMBERING_POLICY },
  }
}

test('all 28 EU27 + UK jurisdictions are registered with verified 2026 rates, currencies, and retention floors', () => {
  assert.equal(FINANCE_INVOICING_JURISDICTION_LIST.length, 28)
  assert.equal(FINANCE_NATIVE_EU_UK_ISSUER_RULESETS.length, 28)
  for (const code of EU_UK_COUNTRY_CODES) {
    assert.ok(FINANCE_INVOICING_JURISDICTIONS[code], `Missing spec for ${code}`)
  }
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.BG.currency, 'EUR')
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.BG.eInvoicing2026.requiresTenDigitNumericNumber, true)
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.EE.vat.standardRatePercent, '24')
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.FI.vat.standardRatePercent, '25.5')
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.SK.vat.standardRatePercent, '23')
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.RO.vat.standardRatePercent, '21')
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.GR.vat.reducedRatePercents.includes('4'), true)
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.DE.retention.vatYears, 8)
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.BE.retention.vatYears, 7)
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.BE.vat.zeroRatePermitted, true)
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.HU.vat.zeroRatePermitted, true)
  assert.equal(FINANCE_INVOICING_JURISDICTIONS.IE.companyRegister.postalCodeOptional, true)
})

test('2026 standalone PDF jurisdictions pass domestic standard VAT while mandatory clearance/e-invoicing states refuse', () => {
  const gatedDomesticVat = new Set<EuUkCountryCode>(['BE', 'PL', 'IT', 'RO', 'HR', 'HU', 'PT', 'GR'])
  for (const code of EU_UK_COUNTRY_CODES) {
    const result = FinanceNativeIssueRuleResultSchema.parse(
      evaluateFinanceNativeIssueRules(euUkFixture(code, { supplyDate: '2026-06-15', issueDate: '2026-06-15' })),
    )
    if (gatedDomesticVat.has(code)) {
      assert.equal(result.status, 'refused', `Expected ${code} domestic VAT PDF to be gated`)
      if (result.status === 'refused') {
        assert.ok(result.failures.some(f => f.code === 'e_invoicing_clearance_required'), `${code} must cite e_invoicing_clearance_required`)
      }
    } else {
      assert.equal(result.status, 'accepted', `Expected ${code} domestic standard VAT PDF to pass, got: ${JSON.stringify(result)}`)
      if (result.status === 'accepted') {
        assert.equal(result.evidence.country, code)
      }
    }
  }
  // France phased mandate: permitted before 2026-09-01, refused on/after 2026-09-01.
  const frAug = evaluateFinanceNativeIssueRules(euUkFixture('FR', { supplyDate: '2026-08-31', issueDate: '2026-08-31', dueDate: '2026-09-15', vatPeriodEnd: '2026-09-30' }))
  assert.equal(frAug.status, 'accepted')
  const frSep = evaluateFinanceNativeIssueRules(euUkFixture('FR', { supplyDate: '2026-09-01', issueDate: '2026-09-01', dueDate: '2026-09-15', vatPeriodEnd: '2026-09-30' }))
  assert.equal(frSep.status, 'refused')
  if (frSep.status === 'refused') {
    assert.ok(frSep.failures.some(f => f.code === 'e_invoicing_clearance_required'))
  }
})

test('rules set 2 covers January 2027 where a PDF is still permitted', () => {
  const january = { supplyDate: '2027-01-04', issueDate: '2027-01-04', dueDate: '2027-01-18', vatPeriodEnd: '2027-01-31', accountingPeriodEnd: '2027-12-31' }
  for (const [code, status] of [['GB', 'accepted'], ['CZ', 'accepted'], ['SK', 'refused'], ['DE', 'refused']] as const)
    assert.equal(evaluateFinanceNativeIssueRules(euUkFixture(code, january)).status, status, code)
})

test('Austria dated 4.9% rate, 6-calendar-month deadline, and >10,000 EUR domestic buyer UID enforcement', () => {
  const beforeJuly = evaluateFinanceNativeIssueRules(euUkFixture('AT', {
    supplyKind: 'goods', taxTreatment: 'reduced', ratePercent: '4.9',
    supplyDate: '2026-06-30', issueDate: '2026-06-30', dueDate: '2026-07-15',
  }))
  assert.equal(beforeJuly.status, 'refused')

  const fromJulyGoods = evaluateFinanceNativeIssueRules(euUkFixture('AT', {
    supplyKind: 'goods', taxTreatment: 'reduced', ratePercent: '4.9',
    supplyDate: '2026-07-01', issueDate: '2026-07-01', dueDate: '2026-07-15', vatPeriodEnd: '2026-09-30',
  }))
  assert.equal(fromJulyGoods.status, 'accepted')

  // Austria 4.9% rate applies only to specified essential foods (goods), never ordinary services.
  const fromJulyServices = evaluateFinanceNativeIssueRules(euUkFixture('AT', {
    supplyKind: 'services', taxTreatment: 'reduced', ratePercent: '4.9', supplyDate: '2026-07-01', issueDate: '2026-07-01', dueDate: '2026-07-15', vatPeriodEnd: '2026-09-30',
  }))
  assert.equal(fromJulyServices.status, 'refused')

  // Exact 6 calendar months: 2026-01-31 -> 2026-07-31 accepted; 2026-08-01 refused.
  const sixMonthsOk = evaluateFinanceNativeIssueRules(euUkFixture('AT', { supplyDate: '2026-01-31', issueDate: '2026-07-31', dueDate: '2026-08-15', vatPeriodEnd: '2026-03-31' }))
  assert.equal(sixMonthsOk.status, 'accepted')
  const sixMonthsLate = evaluateFinanceNativeIssueRules(euUkFixture('AT', { supplyDate: '2026-01-31', issueDate: '2026-08-01', dueDate: '2026-08-15', vatPeriodEnd: '2026-03-31' }))
  assert.equal(sixMonthsLate.status, 'refused')
  if (sixMonthsLate.status === 'refused') assert.ok(sixMonthsLate.failures.some(f => f.code === 'issue_deadline_unsupported'))

  // > €10,000 gross (10 * 1000 = 10,000 net + 20% = 12,000 gross) requires checksum-valid buyer ATU UID.
  const highValueNoUid = evaluateFinanceNativeIssueRules(euUkFixture('AT', { unitPrice: '1000.00', recipientVatId: null }))
  assert.equal(highValueNoUid.status, 'refused')
  const highValueBadChecksum = evaluateFinanceNativeIssueRules(euUkFixture('AT', { unitPrice: '1000.00', recipientVatId: 'ATU12345678' }))
  assert.equal(highValueBadChecksum.status, 'refused')
  const highValueWithUid = evaluateFinanceNativeIssueRules(euUkFixture('AT', { unitPrice: '1000.00', recipientVatId: 'ATU12345675' }))
  assert.equal(highValueWithUid.status, 'accepted')
})

test('Ireland accepts addresses without optional Eircode and enforces 15th-of-following-month domestic deadline', () => {
  const noEircode = evaluateFinanceNativeIssueRules(euUkFixture('IE', {
    omitPostalCode: true, supplyDate: '2026-06-10', issueDate: '2026-07-15', dueDate: '2026-07-30',
  }))
  assert.equal(noEircode.status, 'accepted')

  const late = evaluateFinanceNativeIssueRules(euUkFixture('IE', {
    omitPostalCode: true, supplyDate: '2026-06-10', issueDate: '2026-07-16', dueDate: '2026-07-30',
  }))
  assert.equal(late.status, 'refused')
  if (late.status === 'refused') {
    assert.ok(late.failures.some(f => f.code === 'issue_deadline_unsupported'))
  }
})

test('UK Windsor Framework (GB vs XI), private 3-year vs public 6-year retention, and Czech OSVC Civil Code §435', () => {
  // GB mainland rejects XI VAT ID
  const gbWithXi = evaluateFinanceNativeIssueRules(euUkFixture('GB', {
    territory: 'great_britain', issuerVatId: 'XI999999973',
  }))
  assert.equal(gbWithXi.status, 'refused')

  // NI-EU goods requires XI VAT ID + EU buyer VAT ID + dispatch destination in EU and emits Art. 138 wording
  const niEuGoods = evaluateFinanceNativeIssueRules(euUkFixture('GB', {
    territory: 'northern_ireland', issuerVatId: 'XI999999973',
    supplyKind: 'goods', debtorCountry: 'IE', placeOfSupply: 'IE', serviceLocationCountry: 'IE',
    taxTreatment: 'zero', recipientVatId: 'IE6388047V',
  }))
  assert.equal(niEuGoods.status, 'accepted')
  if (niEuGoods.status === 'accepted') {
    assert.ok(niEuGoods.evidence.mandatoryStatements?.some(s => s.includes('138')))
  }

  // Companies Act 2006 s.388(4): private company 3y / PLC 6y from the date records are made (issueDate)
  const ukPrivateNonVat = evaluateFinanceNativeIssueRules(euUkFixture('GB', {
    vat: false, legalForm: 'uk_private_limited', supplyDate: '2026-06-15', issueDate: '2026-06-15', accountingPeriodEnd: '2026-12-31',
  }))
  assert.equal(ukPrivateNonVat.status, 'accepted')
  if (ukPrivateNonVat.status === 'accepted') {
    assert.equal(ukPrivateNonVat.evidence.minimumRetainThrough, '2029-06-15')
  }
  const ukPlcNonVat = evaluateFinanceNativeIssueRules(euUkFixture('GB', {
    vat: false, legalForm: 'uk_plc', supplyDate: '2026-06-15', issueDate: '2026-06-15', accountingPeriodEnd: '2026-12-31',
  }))
  assert.equal(ukPlcNonVat.status, 'accepted')
  if (ukPlcNonVat.status === 'accepted') {
    assert.equal(ukPlcNonVat.evidence.minimumRetainThrough, '2032-06-15')
  }

  // Czech OSVC without §435 register entry is refused
  const czOsvcNoReg = evaluateFinanceNativeIssueRules(euUkFixture('CZ', {
    legalForm: 'cz_osvc', czechRegisterEntry: null, statutoryDisclosures: {},
  }))
  assert.equal(czOsvcNoReg.status, 'refused')
})

test('strict VAT treatment scoping, non-EU export wording, and 10-year Czech VAT retention on intra-EU reverse charge', () => {
  // Generic exempt refused without line-level statutory basis
  const genericExempt = evaluateFinanceNativeIssueRules(euUkFixture('CZ', { taxTreatment: 'exempt' }))
  assert.equal(genericExempt.status, 'refused')

  // Domestic reverse charge refused without qualifying supply basis
  const domesticRc = evaluateFinanceNativeIssueRules(euUkFixture('CZ', {
    taxTreatment: 'reverse_charge', recipientVatId: 'CZ27082440',
  }))
  assert.equal(domesticRc.status, 'refused')

  // CZ -> DE intra-EU reverse charge services: accepted AND retains 10-year VAT retention under §35(2)!
  const czToDe = evaluateFinanceNativeIssueRules(euUkFixture('CZ', {
    debtorCountry: 'DE', placeOfSupply: 'DE', supplyKind: 'services',
    taxTreatment: 'reverse_charge', currency: 'EUR', recipientVatId: 'DE129274202',
    vatPeriodEnd: '2026-06-30',
  }))
  assert.equal(czToDe.status, 'accepted')
  if (czToDe.status === 'accepted') {
    assert.ok(czToDe.evidence.mandatoryStatements?.some(s => s.includes('Daň odvede zákazník')))
    assert.equal(czToDe.evidence.minimumRetainThrough, '2036-06-30', 'CZ intra-EU VAT invoice must retain 10y VAT floor')
  }

  // CZ -> US goods export emits Art. 146 export wording, NEVER Art. 138 intra-EU wording!
  const czExport = evaluateFinanceNativeIssueRules(euUkFixture('CZ', {
    debtorCountry: 'US', placeOfSupply: 'US', serviceLocationCountry: 'US', supplyKind: 'goods',
    taxTreatment: 'zero', currency: 'USD',
  }))
  assert.equal(czExport.status, 'accepted')
  if (czExport.status === 'accepted') {
    assert.ok(czExport.evidence.mandatoryStatements?.some(s => s.includes('146')))
    assert.equal(czExport.evidence.mandatoryStatements?.some(s => s.includes('138')), false)
  }

  // UK -> US outside-scope services accepted; EU -> EU out_of_scope refused (must use reverse_charge)
  const ukToUs = evaluateFinanceNativeIssueRules(euUkFixture('GB', {
    debtorCountry: 'US', placeOfSupply: 'US', supplyKind: 'services', taxTreatment: 'out_of_scope', currency: 'USD',
  }))
  assert.equal(ukToUs.status, 'accepted')
  const deToFrOos = evaluateFinanceNativeIssueRules(euUkFixture('DE', {
    debtorCountry: 'FR', placeOfSupply: 'FR', supplyKind: 'services', taxTreatment: 'out_of_scope',
  }))
  assert.equal(deToFrOos.status, 'refused')
})

test('FX provenance/recency validation and credit-note local VAT delta computation across 7-year window', () => {
  // Wrong FX method (hmrc_period on CZ invoice) is refused
  const wrongMethod = evaluateFinanceNativeIssueRules(euUkFixture('CZ', {
    currency: 'EUR',
    localTaxFx: {
      method: 'hmrc_period', sourceCurrency: 'EUR', targetCurrency: 'CZK',
      sourceUnits: '1', targetUnits: '25.125', effectiveDate: '2026-06-15', sourceReference: 'HMRC',
    },
  }))
  assert.equal(wrongMethod.status, 'refused')

  // Stale daily rate (>7 days old) is refused
  const staleRate = evaluateFinanceNativeIssueRules(euUkFixture('CZ', {
    currency: 'EUR',
    localTaxFx: {
      method: 'cnb_daily', sourceCurrency: 'EUR', targetCurrency: 'CZK',
      sourceUnits: '1', targetUnits: '25.125', effectiveDate: '2026-06-01', sourceReference: 'CNB',
    },
  }))
  assert.equal(staleRate.status, 'refused')

  // Valid ČNB daily fixing accepted & credit note in 2029 recomputes exact CZK VAT delta (not original invoice VAT!)
  const original = euUkFixture('CZ', {
    currency: 'EUR',
    localTaxFx: {
      method: 'cnb_daily', sourceCurrency: 'EUR', targetCurrency: 'CZK',
      sourceUnits: '1', targetUnits: '25.125', effectiveDate: '2026-06-15', sourceReference: 'CNB daily fixing',
    },
  })
  const origRes = evaluateFinanceNativeIssueRules(original)
  assert.equal(origRes.status, 'accepted')
  if (origRes.status === 'accepted') {
    assert.equal(origRes.evidence.localVat?.netAmount, '25125.00')
    assert.equal(origRes.evidence.localVat?.taxAmount, '5276.25')
  }

  const creditInput: FinanceNativeCorrectionRuleInput = {
    contractVersion: 1,
    context: original.context,
    original,
    originalDocument: { id: id(20), revision: 1, number: 'CZ-2026-0001', issueDate: '2026-06-15' },
    correctionCase: 'agreed_price_reduction',
    reason: 'Agreed partial discount',
    eventDate: '2029-05-10',
    issueDate: '2029-05-15',
    vatStatusUnchanged: true,
    refundOrOffsetDate: null,
    accountingPeriodEnd: '2029-12-31',
    vatPeriodEnd: '2029-06-30',
    retentionExtensionThrough: null,
    legalHold: false,
    priorCredits: [{ lineId: 'svc-1', netAmount: '0.00', taxComponents: [{ componentId: 'vat', amount: '0.00' }] }],
    lines: [{ lineId: 'svc-1', netAmount: '200.00', quantity: '10' }],
    numbering: { seriesId: id(8), issuerId: id(6), policy: FINANCE_NATIVE_NUMBERING_POLICY },
  }
  const creditRes = FinanceNativeCorrectionRuleResultSchema.parse(evaluateFinanceNativeCorrectionRules(creditInput))
  assert.equal(creditRes.status, 'accepted')
  if (creditRes.status === 'accepted') {
    assert.equal(creditRes.recognition, 'requires_recipient_availability_efforts')
    assert.equal(creditRes.netAmount, '200.00')
    assert.equal(creditRes.taxAmount, '42.00')
    assert.equal(creditRes.creditLocalVat?.netAmount, '5025.00')
    assert.equal(creditRes.creditLocalVat?.taxAmount, '1055.25')
    assert.ok(creditRes.creditMandatoryStatements?.some(s => s.includes('Credit note statutory VAT adjustment (CZK)') && s.includes('1055.25 CZK')))
    assert.equal(creditRes.creditMandatoryStatements?.some(s => s.includes('5276.25 CZK')), false)
  }
})

test('non-CZ EU credit notes use statutory_credit_note recognition instead of Czech recipient-availability rules', () => {
  const original = euUkFixture('DE')
  const creditInput: FinanceNativeCorrectionRuleInput = {
    contractVersion: 1,
    context: original.context,
    original,
    originalDocument: { id: id(30), revision: 1, number: 'DE-2026-0001', issueDate: '2026-06-15' },
    correctionCase: 'agreed_price_reduction',
    reason: 'Agreed partial price reduction',
    eventDate: '2026-06-20',
    issueDate: '2026-06-21',
    vatStatusUnchanged: true,
    refundOrOffsetDate: null,
    accountingPeriodEnd: '2026-12-31',
    vatPeriodEnd: null,
    retentionExtensionThrough: null,
    legalHold: false,
    priorCredits: [{ lineId: 'svc-1', netAmount: '0.00', taxComponents: [{ componentId: 'vat', amount: '0.00' }] }],
    lines: [{ lineId: 'svc-1', netAmount: '200.00', quantity: '10' }],
    numbering: { seriesId: id(8), issuerId: id(6), policy: FINANCE_NATIVE_NUMBERING_POLICY },
  }
  const res = FinanceNativeCorrectionRuleResultSchema.parse(evaluateFinanceNativeCorrectionRules(creditInput))
  assert.equal(res.status, 'accepted')
  if (res.status === 'accepted') {
    assert.equal(res.recognition, 'statutory_credit_note')
    assert.equal(res.minimumRetainThrough, '2034-12-31')
  }
})
