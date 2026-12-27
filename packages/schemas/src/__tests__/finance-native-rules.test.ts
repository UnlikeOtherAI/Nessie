import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FINANCE_NATIVE_ISSUER_RULESETS, FINANCE_NATIVE_RULE_SOURCES, FINANCE_NATIVE_RULES_VERSION,
  FinanceNativeRuleDateSchema, FinanceNativeRuleContextSchema, FinanceNativeRuleFailureSchema,
  FinanceNativeCommercialFactsSchema, FinanceNativePolicyEvidenceSchema,
  FinanceNativeIssueRuleInputSchema, FinanceNativeCorrectionRuleInputSchema, financeNativeRulesWindow,
} from '../finance-native-rules.js'
import {
  FINANCE_INVOICING_JURISDICTIONS, FINANCE_NATIVE_RULES_V2_VERSION, domesticPdfPermittedOn,
} from '../finance-invoicing-jurisdictions/index.js'
import { FINANCE_SUPPORTED_ISSUER_RULESETS } from '../finance-issuer.js'

const id = '00000000-0000-4000-8000-000000000001'

test('native country policies are exact immutable versions separate from the foundation effect registry', () => {
  assert.equal(FINANCE_NATIVE_ISSUER_RULESETS.length, 2)
  assert.deepEqual(FINANCE_NATIVE_ISSUER_RULESETS.map(rule => rule.issuingCountryCode), ['GB', 'CZ'])
  assert.ok(Object.isFrozen(FINANCE_NATIVE_ISSUER_RULESETS))
  for (const rule of FINANCE_NATIVE_ISSUER_RULESETS) {
    assert.ok(Object.isFrozen(rule))
    assert.ok(Object.isFrozen(rule.supportedCurrencyCodes))
    assert.ok(Object.isFrozen(rule.requiredIssuerFields))
    assert.equal(rule.reference.version, FINANCE_NATIVE_RULES_VERSION)
    assert.deepEqual(rule.supportedCurrencyCodes, ['GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD'])
  }
  assert.deepEqual(FINANCE_SUPPORTED_ISSUER_RULESETS, [])
  assert.equal(FinanceNativePolicyEvidenceSchema.shape.issueReadiness.safeParse('available').success, false)
  assert.equal(FinanceNativePolicyEvidenceSchema.shape.effectAdmission.safeParse('admitted').success, false)
})

test('each rule set names the dates it covers', () => {
  assert.deepEqual(financeNativeRulesWindow(FINANCE_NATIVE_RULES_VERSION),
    { effectiveFrom: '2026-01-01', effectiveThrough: '2026-12-31' })
  assert.deepEqual(financeNativeRulesWindow(FINANCE_NATIVE_RULES_V2_VERSION),
    { effectiveFrom: '2026-01-01', effectiveThrough: '2027-12-31' })
  for (const version of ['unknown', '', null, undefined]) assert.equal(financeNativeRulesWindow(version), null)
})

test('a phased mandate ends domestic PDF invoices on its own date', () => {
  const { SK, GB, PL } = FINANCE_INVOICING_JURISDICTIONS
  assert.equal(domesticPdfPermittedOn(SK, '2026-12-31'), true)
  assert.equal(domesticPdfPermittedOn(SK, '2027-01-01'), false)
  assert.equal(domesticPdfPermittedOn(GB, '2027-01-01'), true)
  assert.equal(domesticPdfPermittedOn(PL, '2026-06-01'), false)
})

test('source catalogue preserves official URLs, source versions and the access date', () => {
  assert.equal(new Set(FINANCE_NATIVE_RULE_SOURCES.map(source => source.id)).size, FINANCE_NATIVE_RULE_SOURCES.length)
  for (const source of FINANCE_NATIVE_RULE_SOURCES) {
    assert.ok(Object.isFrozen(source))
    assert.ok(source.url.startsWith('https://'))
    assert.ok(source.sourceVersion.length > 0)
    assert.equal(source.accessedOn, '2026-11-08')
  }
  assert.ok(FINANCE_NATIVE_RULE_SOURCES.find(source => source.id === 'CZ-7')?.url.includes('par_146-odst_3'))
})

test('real calendar dates refuse rollover, noncanonical text and numbers', () => {
  for (const value of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-1-01', '2026-11-01\n', 20261101])
    assert.equal(FinanceNativeRuleDateSchema.safeParse(value).success, false)
  for (const value of ['2026-11-01', '2028-02-29']) assert.equal(FinanceNativeRuleDateSchema.safeParse(value).success, true)
})

test('current admission context carries references only, rejecting copied profiles and readiness flags', () => {
  const value = { organizationId: id, teamId: id, operationId: id, actor: { type: 'user', id } }
  assert.equal(FinanceNativeRuleContextSchema.safeParse(value).success, true)
  for (const extra of [{ ownerCountry: 'GB' }, { permissions: ['issue'] }, { ready: true }])
    assert.equal(FinanceNativeRuleContextSchema.safeParse({ ...value, ...extra }).success, false)
  assert.equal(FinanceNativeRuleContextSchema.safeParse({ ...value,
    actor: { type: 'user', id, email: 'operator@example.invalid' } }).success, false)
  assert.equal(FinanceNativeRuleContextSchema.safeParse({ ...value, operationId: null }).success, false)
})

test('tax and domestic facts are mandatory; amount shape and address cannot substitute for them', () => {
  assert.equal(FinanceNativeCommercialFactsSchema.safeParse({}).success, false)
  assert.equal(FinanceNativeIssueRuleInputSchema.safeParse({ contractVersion: 1, country: 'GB', taxRate: '20' }).success,
    false)
  assert.equal(FinanceNativeCommercialFactsSchema.shape.taxTreatment.safeParse('reverse_charge').success, true)
  assert.equal(FinanceNativeCommercialFactsSchema.shape.vatStatus.safeParse('identified_person').success, true)
  assert.equal(FinanceNativeCommercialFactsSchema.shape.localTaxFx.safeParse({ method: 'cnb_daily',
    sourceCurrency: 'JPY', targetCurrency: 'CZK', sourceUnits: '100', targetUnits: '15.5',
    effectiveDate: '2026-11-01', sourceReference: 'Rate fixture' }).success, true)
  assert.equal(FinanceNativeCommercialFactsSchema.shape.localTaxFx.safeParse({ method: 'cnb_daily',
    sourceCurrency: 'JP', targetCurrency: 'CZK', sourceUnits: '100', targetUnits: '15.5',
    effectiveDate: '2026-11-01', sourceReference: 'Rate fixture' }).success, false)
  for (const targetUnits of ['0', '0.000', '1e2', '-0.8', '0.8\n'])
    assert.equal(FinanceNativeCommercialFactsSchema.shape.localTaxFx.safeParse({ method: 'hmrc_period',
      sourceCurrency: 'USD', targetCurrency: 'GBP', sourceUnits: '1', targetUnits,
      effectiveDate: '2026-11-01', sourceReference: 'Rate fixture' }).success, false)
  assert.equal(FinanceNativeCommercialFactsSchema.shape.localTaxFx.safeParse({ method: 'hmrc_period',
    sourceCurrency: 'USD', targetCurrency: 'GBP', sourceUnits: '1', targetUnits: '0.8',
    effectiveDate: '2026-11-01', sourceReference: 'Rate fixture' }).success, true)
})

test('correction input cannot smuggle settlement, refund or replacement state into principal capacity', () => {
  assert.equal(FinanceNativeCorrectionRuleInputSchema.safeParse({ contractVersion: 1, allocatedAmount: '100',
    refundedAmount: '50', replacementInvoiceId: id }).success, false)
  assert.equal(FinanceNativeRuleFailureSchema.safeParse({ path: ['lines', 0, 'netAmount'],
    code: 'correction_rounding_unsupported' }).success, true)
  assert.equal(FinanceNativeRuleFailureSchema.safeParse({ path: ['lines'], code: 'invalid_input',
    suppliedValue: 'private commercial text' }).success, false)
})


test('UK tax-point basis is dated commercial evidence without copied identity or authority flags', () => {
  const shape = FinanceNativeCommercialFactsSchema.shape.ukTaxPointBasis
  const basis = { method: 'invoice_within_14_days', validFrom: '2026-01-01',
    validThrough: null, evidenceReference: id }
  assert.equal(shape.safeParse(null).success, true)
  assert.equal(shape.safeParse(basis).success, true)
  assert.equal(shape.safeParse({ ...basis, method: 'elected_basic' }).success, true)
  for (const extra of [{ allowed: true }, { humanReceiptId: id }, { email: 'issuer@example.invalid' }])
    assert.equal(shape.safeParse({ ...basis, ...extra }).success, false)
  assert.equal(shape.safeParse({ ...basis, evidenceReference: null }).success, false)
})
