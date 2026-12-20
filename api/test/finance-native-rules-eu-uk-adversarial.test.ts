import test from 'node:test'
import assert from 'node:assert/strict'
import { EU_UK_COUNTRY_CODES, type EuUkCountryCode } from '@nessie/schemas/finance-entities'
import {
  FINANCE_INVOICING_JURISDICTIONS,
  FINANCE_NATIVE_EU_UK_ISSUER_RULESETS,
} from '@nessie/schemas/finance-invoicing-jurisdictions'
import {
  FINANCE_NATIVE_NUMBERING_POLICY,
  FinanceNativeCorrectionRuleResultSchema,
  type FinanceNativeCorrectionRuleInput,
  type FinanceNativeIssueRuleInput,
} from '@nessie/schemas/finance-native-rules'
import { FINANCE_MONEY_POLICY_VERSION, type FinanceCurrency } from '@nessie/schemas/finance-money'
import { calculateFinanceInvoice } from '../src/services/finance-money/invoice.js'
import {
  evaluateFinanceNativeCorrectionRules,
  evaluateFinanceNativeIssueRules,
} from '../src/services/finance-native-rules/index.js'
import {
  addWorkingDays,
  verifyCountryVatId,
} from '../src/services/finance-native-rules/eu-uk-helpers.js'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const entered = <T>(value: T) => ({ value, source: { kind: 'entered' as const } })

type Opts = {
  vat?: boolean
  vatStatus?: FinanceNativeIssueRuleInput['facts']['vatStatus']
  currency?: FinanceCurrency
  quantity?: string
  unitPrice?: string
  debtorCountry?: string
  placeOfSupply?: string
  serviceLocationCountry?: string | null
  serviceLocationPostalCode?: string | null
  supplyKind?: 'goods' | 'services'
  supplyDate?: string
  issueDate?: string
  dueDate?: string
  taxTreatment?: FinanceNativeIssueRuleInput['facts']['taxTreatment']
  recipientVatId?: string | null
  enterpriseSizeTier?: 'large_or_eti' | 'vat_group' | 'sme_or_micro'
  ukVatFxMethod?: 'market_selling' | 'hmrc_period'
  regime?: FinanceNativeIssueRuleInput['facts']['regime']
  localTaxFx?: FinanceNativeIssueRuleInput['facts']['localTaxFx']
  taxRegistrations?: { scheme: string; value: string }[]
  vatPeriodEnd?: string | null
}

function buildFixture(country: EuUkCountryCode, opts: Opts = {}): FinanceNativeIssueRuleInput {
  const spec = FINANCE_INVOICING_JURISDICTIONS[country]
  const rule = FINANCE_NATIVE_EU_UK_ISSUER_RULESETS.find(item => item.issuingCountryCode === country)!
  const vat = opts.vat ?? true
  const currency = opts.currency ?? spec.currency
  const taxTreatment = opts.taxTreatment ?? (vat ? 'domestic_standard' : 'non_registered_domestic')
  const debtorCountry = opts.debtorCountry ?? country
  const placeOfSupply = opts.placeOfSupply ?? debtorCountry
  const chargeTax = taxTreatment === 'domestic_standard' || taxTreatment === 'reduced'
  const supplyDate = opts.supplyDate ?? '2026-06-15'
  const issueDate = opts.issueDate ?? supplyDate
  const dueDate = opts.dueDate ?? '2026-06-30'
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
        legalName: entered('Counterparty Business'),
        address: {
          lines: [entered('10 High Street')],
          locality: entered('Metro City'),
          postalCode: entered('10000'),
          countryCode: entered(debtorCountry),
        },
        ...(opts.recipientVatId ? { taxIdentifier: entered(opts.recipientVatId) } : {}),
      },
    },
    serviceLocation: opts.serviceLocationCountry ? {
      address: {
        lines: [entered('Warehouse 4')],
        locality: entered('Destination City'),
        ...(opts.serviceLocationPostalCode === null ? {} : { postalCode: entered(opts.serviceLocationPostalCode ?? '20000') }),
        countryCode: entered(opts.serviceLocationCountry),
      },
    } : null,
    deliveryContact: null, payer: null, issuerIntent: {},
    currency: entered(currency),
    issueDate: entered(issueDate),
    dueDate: entered(dueDate),
    terms: entered('Net 15'),
    lines: [{
      lineId: 'line-1',
      description: entered('Commercial supply'),
      quantity: entered(opts.quantity ?? '1'),
      unitPrice: entered(opts.unitPrice ?? '100.00'),
      discountPercent: entered('0'),
      tax: entered(chargeTax
        ? { mode: 'exclusive' as const, components: [{ componentId: 'vat', ratePercent: spec.vat.standardRatePercent }] }
        : { mode: 'none' as const }),
    }],
    evidence: [],
  }
  const reqFields = new Set(spec.companyRegister.requiredCorporateStatutoryFields)
  const disclosures: NonNullable<FinanceNativeIssueRuleInput['facts']['statutoryDisclosures']> = {
    ...(reqFields.has('place_of_registration') ? { placeOfRegistration: country === 'GB' ? 'England and Wales' : spec.countryName } : {}),
    ...(reqFields.has('register_entry') ? { registerEntry: `${spec.companyRegister.registrationLabel}, Entry 42` } : {}),
    ...(reqFields.has('managing_directors') ? { managingDirectors: 'Jane Doe' } : {}),
    ...(reqFields.has('share_capital') ? { shareCapital: `10,000 ${spec.currency}` } : {}),
    ...(reqFields.has('late_payment_terms') ? { latePaymentTerms: 'Penalties 3x legal rate + EUR 40 recovery fee' } : {}),
    ...(reqFields.has('tax_office') ? { taxOffice: 'DOY A Athens' } : {}),
  }
  const vatStatus = opts.vatStatus ?? (vat ? 'registered' : 'non_registered')
  const taxPointDate = chargeTax ? (country === 'GB' ? issueDate : supplyDate) : null
  return {
    contractVersion: 1,
    context: { organizationId: id(1), teamId: id(2), operationId: id(4), actor: { type: 'user', id: id(5) } },
    issuer: {
      schemaVersion: 1,
      reference: { organizationId: id(1), teamId: id(2), issuerId: id(6), configurationVersion: 1 },
      business: {
        legalName: `UnlikeOtherAI ${country} Ltd`,
        postalAddress: { lines: ['1 Business Way'], locality: 'Capital', postalCode: '10001', countryCode: country },
        registrations: [{ scheme: spec.companyRegister.registrationScheme, value: spec.companyRegister.registrationExample }],
        taxRegistrations: opts.taxRegistrations ?? (vat ? [{ scheme: spec.vat.vatScheme, value: spec.vat.vatExample }] : []),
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
        lineId: line.lineId, quantity: line.quantity.value, unitPrice: line.unitPrice.value,
        discountPercent: line.discountPercent.value, tax: line.tax.value,
      })),
    }),
    facts: {
      legalForm: country === 'GB' ? 'uk_private_limited' : country === 'CZ' ? 'cz_sro' : 'eu_private_limited',
      issuerEstablishedCountryCode: country,
      debtorEstablishedCountryCode: debtorCountry,
      placeOfSupplyCountryCode: placeOfSupply,
      territory: spec.defaultTerritory,
      recipientKind: 'business',
      supplyKind: opts.supplyKind ?? 'services',
      supplyStatus: 'completed',
      regime: opts.regime ?? 'ordinary',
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
      czechRegisterEntry: country === 'CZ' ? 'Městský soud v Praze, oddíl C, vložka 12345' : null,
      statutoryDisclosures: disclosures,
      recipientTaxIdentifier: opts.recipientVatId
        ? { status: 'allocated', value: opts.recipientVatId }
        : { status: 'not_allocated' },
      dueDateBasis: 'agreed_date',
      electronicRecipientAgreement: true,
      plannedAvailabilityDate: issueDate,
      accountingPeriodEnd: `${issueDate.slice(0, 4)}-12-31`,
      vatPeriodEnd: opts.vatPeriodEnd !== undefined ? opts.vatPeriodEnd : (vatStatus === 'registered' ? '2026-06-30' : null),
      retentionExtensionThrough: null,
      legalHold: false,
      accountingResponsibilityReference: country === 'CZ' ? id(10) : null,
      ...(opts.enterpriseSizeTier ? { enterpriseSizeTier: opts.enterpriseSizeTier } : {}),
      ...(opts.ukVatFxMethod ? { ukVatFxMethod: opts.ukVatFxMethod } : {}),
      localTaxFx: opts.localTaxFx ?? null,
    },
    numbering: { seriesId: id(7), issuerId: id(6), policy: FINANCE_NATIVE_NUMBERING_POLICY },
  }
}

test('L1: Belgium small-business VAT exemption and France cross-border e-reporting are gated', () => {
  const beSmallBiz = evaluateFinanceNativeIssueRules(buildFixture('BE', {
    vat: false, vatStatus: 'non_registered', taxTreatment: 'non_registered_domestic', vatPeriodEnd: null,
  }))
  assert.equal(beSmallBiz.status, 'refused')
  if (beSmallBiz.status === 'refused') assert.ok(beSmallBiz.failures.some(f => f.code === 'e_invoicing_clearance_required'))
  // France cross-border B2B permitted before 2026-09-01, gated on/after 2026-09-01 for phased e-reporting.
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('FR', {
    debtorCountry: 'DE', placeOfSupply: 'DE', supplyKind: 'services', taxTreatment: 'reverse_charge',
    recipientVatId: 'DE129274202', supplyDate: '2026-06-15', issueDate: '2026-06-15', dueDate: '2026-06-30',
  })).status, 'accepted')
  const frCrossSep = evaluateFinanceNativeIssueRules(buildFixture('FR', {
    debtorCountry: 'DE', placeOfSupply: 'DE', supplyKind: 'services', taxTreatment: 'reverse_charge',
    recipientVatId: 'DE129274202', supplyDate: '2026-09-01', issueDate: '2026-09-01', dueDate: '2026-09-15', vatPeriodEnd: '2026-09-30',
  }))
  assert.equal(frCrossSep.status, 'refused')
  if (frCrossSep.status === 'refused') assert.ok(frCrossSep.failures.some(f => f.code === 'e_invoicing_clearance_required'))

  // France VAT-registered SME/micro enters e-invoicing & cross-border e-reporting on 2027-09-01 (not 2026-09-01).
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('FR', {
    debtorCountry: 'DE', placeOfSupply: 'DE', supplyKind: 'services', taxTreatment: 'reverse_charge', recipientVatId: 'DE129274202',
    enterpriseSizeTier: 'sme_or_micro', supplyDate: '2026-09-01', issueDate: '2026-09-01', dueDate: '2026-09-15', vatPeriodEnd: '2026-09-30',
  })).status, 'accepted')
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('FR', {
    debtorCountry: 'DE', placeOfSupply: 'DE', supplyKind: 'services', taxTreatment: 'reverse_charge', recipientVatId: 'DE129274202',
    enterpriseSizeTier: 'sme_or_micro', supplyDate: '2027-09-01', issueDate: '2027-09-01', dueDate: '2027-09-15', vatPeriodEnd: '2027-09-30',
  })).status, 'refused')
  // France VAT group and non-registered large/ETI both enter 2026-09-01 cohort; post-mandate credit against pre-mandate invoice is refused.
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('FR', {
    debtorCountry: 'DE', placeOfSupply: 'DE', supplyKind: 'services', taxTreatment: 'reverse_charge', recipientVatId: 'DE129274202',
    enterpriseSizeTier: 'vat_group', supplyDate: '2026-09-01', issueDate: '2026-09-01', dueDate: '2026-09-15', vatPeriodEnd: '2026-09-30',
  })).status, 'refused')
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('FR', {
    vat: false, vatStatus: 'non_registered', taxTreatment: 'non_registered_domestic', vatPeriodEnd: null,
    enterpriseSizeTier: 'large_or_eti', supplyDate: '2026-09-01', issueDate: '2026-09-01', dueDate: '2026-09-15',
  })).status, 'refused')
  const frPreMandateOrig = buildFixture('FR', { supplyDate: '2026-06-15', issueDate: '2026-06-15', dueDate: '2026-06-30' })
  assert.equal(evaluateFinanceNativeCorrectionRules({
    contractVersion: 1, context: frPreMandateOrig.context, original: frPreMandateOrig,
    originalDocument: { id: id(55), revision: 1, number: 'FR-1', issueDate: '2026-06-15' },
    correctionCase: 'agreed_price_reduction', reason: 'Post-mandate credit', eventDate: '2026-09-01', issueDate: '2026-09-01',
    vatStatusUnchanged: true, refundOrOffsetDate: null, accountingPeriodEnd: '2026-12-31', vatPeriodEnd: '2026-09-30',
    retentionExtensionThrough: null, legalHold: false,
    priorCredits: [{ lineId: 'line-1', netAmount: '0.00', taxComponents: [{ componentId: 'vat', amount: '0.00' }] }],
    lines: [{ lineId: 'line-1', netAmount: '10.00', quantity: '1' }],
    numbering: { seriesId: id(8), issuerId: id(6), policy: FINANCE_NATIVE_NUMBERING_POLICY },
  }).status, 'refused')
  // France non-VAT franchise en base requires explicit sme_or_micro tier for 2027 deferral; omitted tier fails closed at Sep 2026.
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('FR', {
    vat: false, vatStatus: 'non_registered', debtorCountry: 'US', placeOfSupply: 'US', supplyKind: 'services',
    taxTreatment: 'out_of_scope', currency: 'USD', vatPeriodEnd: null, enterpriseSizeTier: 'sme_or_micro',
    supplyDate: '2026-09-01', issueDate: '2026-09-01', dueDate: '2026-09-15',
  })).status, 'accepted')
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('FR', {
    vat: false, vatStatus: 'non_registered', debtorCountry: 'US', placeOfSupply: 'US', supplyKind: 'services',
    taxTreatment: 'out_of_scope', currency: 'USD', vatPeriodEnd: null,
    supplyDate: '2026-09-01', issueDate: '2026-09-01', dueDate: '2026-09-15',
  })).status, 'refused')
  // Germany Kleinunternehmer (§ 34a UStDV) accepts Steuernummer, USt-IdNr., or KU-IdNr. (DE...-EX); refuses missing/corrupt ID.
  for (const [regs, expected] of [
    [[], 'refused'], [[{ scheme: 'DE_STEUERNUMMER', value: '12345678901' }], 'accepted'],
    [[{ scheme: 'DE_KU_IDNR', value: 'DE129274202-EX' }], 'accepted'],
    [[{ scheme: 'DE_KU_IDNR', value: 'DE129274203-EX' }], 'refused'],
    [[{ scheme: 'DE_KU_IDNR', value: 'DE129274202/EX' }], 'refused'],
  ] as const) {
    assert.equal(evaluateFinanceNativeIssueRules(buildFixture('DE', {
      vat: false, vatStatus: 'non_registered', taxTreatment: 'non_registered_domestic', vatPeriodEnd: null,
      taxRegistrations: [...regs], supplyDate: '2027-02-01', issueDate: '2027-02-01', dueDate: '2027-02-15',
    })).status, expected)
  }
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('SK', {
    vat: false, vatStatus: 'non_registered', taxTreatment: 'non_registered_domestic', vatPeriodEnd: null,
    supplyDate: '2027-02-01', issueDate: '2027-02-01', dueDate: '2027-02-15',
  })).status, 'accepted')
})

test('L2: Goods movement requires explicit destination, EU->NI Windsor Framework requires BT postcode, and all 28 VAT IDs verify checksums', () => {
  // Missing serviceLocation refuses intra-EU goods and non-EU export.
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('DE', {
    debtorCountry: 'FR', placeOfSupply: 'FR', supplyKind: 'goods', taxTreatment: 'zero', recipientVatId: 'FR27552032534', serviceLocationCountry: null,
  })).status, 'refused')
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('DE', {
    debtorCountry: 'US', placeOfSupply: 'US', supplyKind: 'goods',
    taxTreatment: 'zero', currency: 'USD', serviceLocationCountry: null,
  })).status, 'refused')

  // EU -> Northern Ireland (XI VAT ID + BT postcode) goods supply classified as intra-EU (Art. 138).
  const deToNiGoods = evaluateFinanceNativeIssueRules(buildFixture('DE', {
    debtorCountry: 'GB', placeOfSupply: 'GB', serviceLocationCountry: 'GB', serviceLocationPostalCode: 'BT1 5GS',
    supplyKind: 'goods', taxTreatment: 'zero', recipientVatId: 'XI999999973',
  }))
  assert.equal(deToNiGoods.status, 'accepted')
  if (deToNiGoods.status === 'accepted') {
    assert.ok(deToNiGoods.evidence.mandatoryStatements?.some(s => s.includes('6a UStG')))
    assert.equal(deToNiGoods.evidence.mandatoryStatements?.some(s => s.includes('Ausfuhrlieferung')), false)
  }

  // EU -> XI-registered buyer shipping to Great Britain (London EC1A 1BB) is an export (Art. 146), NOT intra-EU (HMRC VATNIEU3100).
  const deToXiInGb = evaluateFinanceNativeIssueRules(buildFixture('DE', {
    debtorCountry: 'GB', placeOfSupply: 'GB', serviceLocationCountry: 'GB', serviceLocationPostalCode: 'EC1A 1BB',
    supplyKind: 'goods', taxTreatment: 'zero', recipientVatId: 'XI999999973',
  }))
  assert.equal(deToXiInGb.status, 'accepted')
  if (deToXiInGb.status === 'accepted') {
    assert.ok(deToXiInGb.evidence.mandatoryStatements?.some(s => s.includes('Ausfuhrlieferung')))
    assert.equal(deToXiInGb.evidence.mandatoryStatements?.some(s => s.includes('6a UStG')), false)
  }

  // EU -> NI (BT) without XI, blank, malformed, and BFPO (BF1 1AA = Lisburn NI) postcodes are all refused.
  for (const postcode of ['BT1 5GS', null, 'INVALID-123', 'BF1 1AA']) {
    assert.equal(evaluateFinanceNativeIssueRules(buildFixture('DE', {
      debtorCountry: 'GB', placeOfSupply: 'GB', serviceLocationCountry: 'GB', serviceLocationPostalCode: postcode,
      supplyKind: 'goods', taxTreatment: 'zero', recipientVatId: 'GB999999973',
    })).status, 'refused')
  }

  // Slovak 3rd-digit restriction: 2010000003 is divisible by 11 but 3rd digit '1' is invalid per BMF/VIES rules.
  assert.equal(verifyCountryVatId('SK', 'SK2010000003'), false)

  // All 28 EU27 + UK VAT examples pass checksum verification, and corrupting a digit rejects every single country.
  for (const code of EU_UK_COUNTRY_CODES) {
    const example = FINANCE_INVOICING_JURISDICTIONS[code].vat.vatExample
    assert.equal(verifyCountryVatId(code, example), true, `${code} vatExample ${example} must pass checksum`)
    const lastChar = example.at(-1)!
    const mutated = /[0-9]/.test(lastChar)
      ? `${example.slice(0, -1)}${(Number(lastChar) + 1) % 10}`
      : `${example.slice(0, -1)}${lastChar === 'A' ? 'B' : 'A'}`
    // NL BTW has two checksum passes (ISO 7064 + 11-proef) on body digits, so mutate digit index 10 for NL/SE.
    const corrupt = code === 'NL' ? 'NL850123459B02'
      : code === 'SE' ? 'SE559123456201'
        : code === 'FR' ? 'FR28552032534'
          : mutated
    assert.equal(verifyCountryVatId(code, corrupt), false, `${code} corrupted VAT ${corrupt} must fail checksum`)
  }
})

test('L4: France immediate domestic deadline (including franchise en base) and Portugal public holiday working days', () => {
  const frNextDay = evaluateFinanceNativeIssueRules(buildFixture('FR', {
    supplyDate: '2026-06-15', issueDate: '2026-06-16', dueDate: '2026-06-30',
  }))
  assert.equal(frNextDay.status, 'refused')
  if (frNextDay.status === 'refused') assert.ok(frNextDay.failures.some(f => f.code === 'issue_deadline_unsupported'))
  // French franchise en base (non_registered_domestic) remains subject to Art. 289 CGI immediate issuance.
  const frFranchiseLate = evaluateFinanceNativeIssueRules(buildFixture('FR', {
    vat: false, vatStatus: 'non_registered', taxTreatment: 'non_registered_domestic', vatPeriodEnd: null,
    supplyDate: '2026-06-15', issueDate: '2026-06-16', dueDate: '2026-06-30',
  }))
  assert.equal(frFranchiseLate.status, 'refused')
  if (frFranchiseLate.status === 'refused') assert.ok(frFranchiseLate.failures.some(f => f.code === 'issue_deadline_unsupported'))
  // Portugal 2026-06-03 + 5 working days skips Corpus Christi (2026-06-04), Sat/Sun (06-06/07), and Dia de Portugal (2026-06-10).
  assert.equal(addWorkingDays('2026-06-03', 5, 'PT'), '2026-06-12')
  // Good Friday 2026-04-03 is skipped too: 2026-04-02 + 1 PT working day -> 2026-04-06.
  assert.equal(addWorkingDays('2026-04-02', 1, 'PT'), '2026-04-06')
})

test('L5: FX checks UK market selling, DK May 1 & RO Orthodox Easter bank holidays, CNB Jul 5-6, and concordant partial credit FX', () => {
  // UK offline FX requires issuer's adopted ukVatFxMethod === 'market_selling'; unset or hmrc_period fail closed.
  const gbMarketFx = { method: 'market_selling' as const, sourceCurrency: 'EUR', targetCurrency: 'GBP' as const, sourceUnits: '1', targetUnits: '0.85', effectiveDate: '2026-06-02', sourceReference: 'UK market' }
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('GB', { currency: 'EUR', supplyDate: '2026-06-02', issueDate: '2026-06-02', ukVatFxMethod: 'market_selling', localTaxFx: gbMarketFx })).status, 'accepted')
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('GB', { currency: 'EUR', supplyDate: '2026-06-02', issueDate: '2026-06-02', localTaxFx: gbMarketFx })).status, 'refused')
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('GB', { currency: 'EUR', supplyDate: '2026-06-02', issueDate: '2026-06-02', ukVatFxMethod: 'hmrc_period', localTaxFx: gbMarketFx })).status, 'refused')
  // DK May 1 bank holiday & RO Orthodox Good Friday (Apr 10) / Easter Monday (Apr 13) carry-forwards accepted.
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('DK', {
    currency: 'EUR', supplyDate: '2026-05-04', issueDate: '2026-05-04', dueDate: '2026-05-18', vatPeriodEnd: '2026-06-30',
    localTaxFx: { method: 'national_central_bank', sourceCurrency: 'EUR', targetCurrency: 'DKK', sourceUnits: '1', targetUnits: '7.46', effectiveDate: '2026-04-30', sourceReference: 'DN Apr 30' },
  })).status, 'accepted')
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('RO', {
    currency: 'EUR', supplyDate: '2026-04-14', issueDate: '2026-04-14', dueDate: '2026-04-28', vatPeriodEnd: '2026-06-30',
    localTaxFx: { method: 'national_central_bank', sourceCurrency: 'EUR', targetCurrency: 'RON', sourceUnits: '1', targetUnits: '4.97', effectiveDate: '2026-04-09', sourceReference: 'BNR Apr 9' },
  })).status, 'accepted')

  // Czech CNB holiday carry-forward: Jul 5 (Sun) & Jul 6 (Mon Czech Jan Hus Day) -> Fri Jul 3 fixing valid on Tue Jul 7!
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('CZ', {
    currency: 'USD', supplyDate: '2026-07-07', issueDate: '2026-07-07', dueDate: '2026-07-21', vatPeriodEnd: '2026-09-30',
    localTaxFx: { method: 'cnb_daily', sourceCurrency: 'USD', targetCurrency: 'CZK', sourceUnits: '1', targetUnits: '22.5', effectiveDate: '2026-07-03', sourceReference: 'CNB Jul 3' },
  })).status, 'accepted')
  // Monday CNB rate (2026-06-15) used on Wednesday (2026-06-17) when Tuesday was a business day is refused.
  assert.equal(evaluateFinanceNativeIssueRules(buildFixture('CZ', {
    currency: 'USD', supplyDate: '2026-06-17', issueDate: '2026-06-17',
    localTaxFx: { method: 'cnb_daily', sourceCurrency: 'USD', targetCurrency: 'CZK', sourceUnits: '1', targetUnits: '22.5', effectiveDate: '2026-06-15', sourceReference: 'CNB Mon' },
  })).status, 'refused')

  // Concordant cumulative-difference credit FX: 22.5 CZK/USD on USD 2.00 net / USD 0.42 VAT (= 9.45 CZK).
  // Two equal USD 1.00 net / USD 0.21 VAT partial credits must produce 4.73 + 4.72 = 9.45 CZK (never 4.73 + 4.73 = 9.46!).
  const original = buildFixture('CZ', {
    currency: 'USD', quantity: '2', unitPrice: '1.00',
    supplyDate: '2026-06-15', issueDate: '2026-06-15', dueDate: '2026-06-30',
    localTaxFx: {
      method: 'cnb_daily', sourceCurrency: 'USD', targetCurrency: 'CZK',
      sourceUnits: '1', targetUnits: '22.5', effectiveDate: '2026-06-15', sourceReference: 'CNB 2026-06-15',
    },
  })
  const origRes = evaluateFinanceNativeIssueRules(original)
  assert.equal(origRes.status, 'accepted')
  if (origRes.status === 'accepted') {
    assert.equal(origRes.evidence.localVat?.taxAmount, '9.45')
  }

  const baseCredit: FinanceNativeCorrectionRuleInput = {
    contractVersion: 1,
    context: original.context,
    original,
    originalDocument: { id: id(20), revision: 1, number: 'CZ-2026-0001', issueDate: '2026-06-15' },
    correctionCase: 'agreed_price_reduction',
    reason: 'Partial credit 1',
    eventDate: '2026-06-20',
    issueDate: '2026-06-22',
    vatStatusUnchanged: true,
    refundOrOffsetDate: null,
    accountingPeriodEnd: '2026-12-31',
    vatPeriodEnd: '2026-06-30',
    retentionExtensionThrough: null,
    legalHold: false,
    priorCredits: [{ lineId: 'line-1', netAmount: '0.00', taxComponents: [{ componentId: 'vat', amount: '0.00' }] }],
    lines: [{ lineId: 'line-1', netAmount: '1.00', quantity: '2' }],
    numbering: { seriesId: id(8), issuerId: id(6), policy: FINANCE_NATIVE_NUMBERING_POLICY },
  }
  const c1 = FinanceNativeCorrectionRuleResultSchema.parse(evaluateFinanceNativeCorrectionRules(baseCredit))
  assert.equal(c1.status === 'accepted' ? c1.creditLocalVat?.taxAmount : null, '4.73')
  const c2 = FinanceNativeCorrectionRuleResultSchema.parse(evaluateFinanceNativeCorrectionRules({
    ...baseCredit, reason: 'Partial credit 2',
    priorCredits: [{ lineId: 'line-1', netAmount: '1.00', taxComponents: [{ componentId: 'vat', amount: '0.21' }] }],
  }))
  assert.equal(c2.status === 'accepted' ? c2.creditLocalVat?.taxAmount : null, '4.72')
})

test('L6: Country-specific correction windows, CZ eventDate cutoff into Jan year+8, ES Art. 15, BG 5d, and VAT-registered zero/RC credits', () => {
  const czOrig = buildFixture('CZ', { supplyDate: '2026-06-15', issueDate: '2026-06-15', dueDate: '2026-06-30' })
  // CZ §42(9): event on 2033-12-28 (within 7 calendar years) with issue on 2034-01-05 (<= 15 days) MUST be accepted!
  const czDecEventJanIssue = evaluateFinanceNativeCorrectionRules({
    contractVersion: 1, context: czOrig.context, original: czOrig,
    originalDocument: { id: id(40), revision: 1, number: 'CZ-1', issueDate: '2026-06-15' },
    correctionCase: 'agreed_price_reduction', reason: 'Late Dec 2033 agreed rebate',
    eventDate: '2033-12-28', issueDate: '2034-01-05', vatStatusUnchanged: true, refundOrOffsetDate: null,
    accountingPeriodEnd: '2034-12-31', vatPeriodEnd: '2033-12-31', retentionExtensionThrough: null, legalHold: false,
    priorCredits: [{ lineId: 'line-1', netAmount: '0.00', taxComponents: [{ componentId: 'vat', amount: '0.00' }] }],
    lines: [{ lineId: 'line-1', netAmount: '20.00', quantity: '1' }],
    numbering: { seriesId: id(8), issuerId: id(6), policy: FINANCE_NATIVE_NUMBERING_POLICY },
  })
  assert.equal(czDecEventJanIssue.status, 'accepted')

  // UK VAT Regs 1995 Reg. 38 agreed price reductions are NOT subject to VATA 1994 s.80's 4-year error-claim cap.
  const gbOrig = buildFixture('GB', { supplyDate: '2026-06-15', issueDate: '2026-06-15', dueDate: '2026-06-30' })
  assert.equal(evaluateFinanceNativeCorrectionRules({
    contractVersion: 1, context: gbOrig.context, original: gbOrig,
    originalDocument: { id: id(41), revision: 1, number: 'GB-1', issueDate: '2026-06-15' },
    correctionCase: 'agreed_price_reduction', reason: 'Reg. 38 agreed price reduction',
    eventDate: '2031-01-10', issueDate: '2031-01-12', vatStatusUnchanged: true, refundOrOffsetDate: '2031-01-10',
    accountingPeriodEnd: '2031-12-31', vatPeriodEnd: '2031-03-31', retentionExtensionThrough: null, legalHold: false,
    priorCredits: [{ lineId: 'line-1', netAmount: '0.00', taxComponents: [{ componentId: 'vat', amount: '0.00' }] }],
    lines: [{ lineId: 'line-1', netAmount: '20.00', quantity: '1' }],
    numbering: { seriesId: id(8), issuerId: id(6), policy: FINANCE_NATIVE_NUMBERING_POLICY },
  }).status, 'accepted')

  // Bulgaria VAT Act Art. 115 enforces a 5-calendar-day credit-note deadline from eventDate (not 15th of following month).
  const bgOrig = buildFixture('BG', { supplyDate: '2026-06-15', issueDate: '2026-06-15', dueDate: '2026-06-30' })
  const bgBase = {
    contractVersion: 1 as const, context: bgOrig.context, original: bgOrig,
    originalDocument: { id: id(43), revision: 1 as const, number: '0000000001', issueDate: '2026-06-15' },
    correctionCase: 'agreed_price_reduction' as const, reason: 'Art. 115 price reduction',
    eventDate: '2026-06-20', vatStatusUnchanged: true, refundOrOffsetDate: null,
    accountingPeriodEnd: '2026-12-31', vatPeriodEnd: null, retentionExtensionThrough: null, legalHold: false,
    priorCredits: [{ lineId: 'line-1', netAmount: '0.00', taxComponents: [{ componentId: 'vat', amount: '0.00' }] }],
    lines: [{ lineId: 'line-1', netAmount: '20.00', quantity: '1' }],
    numbering: { seriesId: id(8), issuerId: id(6), policy: FINANCE_NATIVE_NUMBERING_POLICY },
  }
  assert.equal(evaluateFinanceNativeCorrectionRules({ ...bgBase, issueDate: '2026-06-25' }).status, 'accepted')
  const bgAfter5Days = evaluateFinanceNativeCorrectionRules({ ...bgBase, issueDate: '2026-06-26' })
  assert.equal(bgAfter5Days.status, 'refused')
  if (bgAfter5Days.status === 'refused') assert.ok(bgAfter5Days.failures.some(f => f.code === 'issue_deadline_unsupported'))

  // Spain RD 1619/2012 Art. 15(3) & LIVA Art. 80(1): prompt issue upon awarenessDate, 4-year outer limit from eventDate.
  const esOrig = buildFixture('ES', { supplyDate: '2026-06-15', issueDate: '2026-06-15', dueDate: '2026-06-30' })
  const esBase = {
    contractVersion: 1 as const, context: esOrig.context, original: esOrig,
    originalDocument: { id: id(44), revision: 1 as const, number: 'ES-1', issueDate: '2026-06-15' },
    correctionCase: 'agreed_price_reduction' as const, reason: 'Art. 80 price reduction',
    vatStatusUnchanged: true, refundOrOffsetDate: null, vatPeriodEnd: null, retentionExtensionThrough: null, legalHold: false,
    priorCredits: [{ lineId: 'line-1', netAmount: '0.00', taxComponents: [{ componentId: 'vat', amount: '0.00' }] }],
    lines: [{ lineId: 'line-1', netAmount: '20.00', quantity: '1' }],
    numbering: { seriesId: id(8), issuerId: id(6), policy: FINANCE_NATIVE_NUMBERING_POLICY },
  }
  assert.equal(evaluateFinanceNativeCorrectionRules({ ...esBase, eventDate: '2026-06-20', awarenessDate: '2026-08-10', issueDate: '2026-08-10', accountingPeriodEnd: '2026-12-31' }).status, 'accepted')
  assert.equal(evaluateFinanceNativeCorrectionRules({ ...esBase, eventDate: '2026-06-20', awarenessDate: '2026-08-10', issueDate: '2026-08-11', accountingPeriodEnd: '2026-12-31' }).status, 'refused')
  assert.equal(evaluateFinanceNativeCorrectionRules({ ...esBase, eventDate: '2026-06-20', awarenessDate: '2030-06-21', issueDate: '2030-06-21', accountingPeriodEnd: '2030-12-31' }).status, 'refused')

  // VAT-registered reverse-charge credit is statutory VAT credit (NOT commercial_only) and enforces vatPeriodEnd.
  const czRcOrig = buildFixture('CZ', {
    debtorCountry: 'DE', placeOfSupply: 'DE', supplyKind: 'services',
    taxTreatment: 'reverse_charge', currency: 'EUR', recipientVatId: 'DE129274202', vatPeriodEnd: '2026-06-30',
  })
  const czRcBase = {
    contractVersion: 1 as const, context: czRcOrig.context, original: czRcOrig,
    originalDocument: { id: id(42), revision: 1 as const, number: 'CZ-RC-1', issueDate: '2026-06-15' },
    correctionCase: 'agreed_price_reduction' as const, reason: 'Price adjustment on intra-EU service',
    eventDate: '2026-06-20', issueDate: '2026-06-22', vatStatusUnchanged: true, refundOrOffsetDate: null,
    accountingPeriodEnd: '2026-12-31', retentionExtensionThrough: null, legalHold: false,
    priorCredits: [{ lineId: 'line-1', netAmount: '0.00', taxComponents: [] }],
    lines: [{ lineId: 'line-1', netAmount: '25.00', quantity: '1' }],
    numbering: { seriesId: id(8), issuerId: id(6), policy: FINANCE_NATIVE_NUMBERING_POLICY },
  }
  assert.equal(evaluateFinanceNativeCorrectionRules({ ...czRcBase, vatPeriodEnd: null }).status, 'refused')
  const czRcCreditWithPeriod = FinanceNativeCorrectionRuleResultSchema.parse(
    evaluateFinanceNativeCorrectionRules({ ...czRcBase, vatPeriodEnd: '2026-06-30' }),
  )
  assert.equal(czRcCreditWithPeriod.status, 'accepted')
  if (czRcCreditWithPeriod.status === 'accepted') {
    assert.equal(czRcCreditWithPeriod.recognition, 'requires_recipient_availability_efforts')
    assert.equal(czRcCreditWithPeriod.minimumRetainThrough, '2036-06-30')
  }
})
