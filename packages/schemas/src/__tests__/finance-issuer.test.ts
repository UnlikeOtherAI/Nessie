import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FINANCE_SUPPORTED_ISSUER_RULESETS, FinanceEconomicAuthoritySchema, FinanceIssuerConfigurationSchema,
  FinanceIssuerReadinessSchema, FinanceIssuerReferenceSchema, FinanceIssuerRulesetSchema,
  evaluateFinanceIssuerReadiness, hasSameFinanceEconomicAuthority,
} from '../finance-issuer.js'

const id = (suffix: number): string => '00000000-0000-4000-8000-' + String(suffix).padStart(12, '0')
const policy = (name: string) => ({ id: name, version: 'fixture-v1' })
const reference = () => ({ organizationId: id(1), teamId: id(2), issuerId: id(3), configurationVersion: 1 })
const configuration = () => FinanceIssuerConfigurationSchema.parse({
  schemaVersion: 1, reference: reference(), business: { registrations: [], taxRegistrations: [] },
  issuingCountryCode: null, defaultCurrencyCode: null, ruleset: null, retentionPolicy: null,
})
// Synthetic contract only; the fixture establishes no jurisdiction's legal requirements.
const ruleset = () => FinanceIssuerRulesetSchema.parse({
  reference: policy('synthetic-rules'), issuingCountryCode: 'GB', supportedCurrencyCodes: ['GBP'],
  taxPolicy: policy('tax'), roundingPolicy: policy('rounding'), numberingPolicy: policy('numbering'),
  correctionPolicy: policy('correction'), retentionPolicy: policy('retention'),
  requiredIssuerFields: ['legal_name', 'postal_address', 'registration'],
})
const filled = () => FinanceIssuerConfigurationSchema.parse({
  ...configuration(), business: { legalName: 'Fictional Issuer Ltd',
    postalAddress: { lines: ['1 Fixture Road'], countryCode: 'GB' },
    registrations: [{ scheme: 'fixture-registration', value: 'fixture-001' }], taxRegistrations: [] },
  issuingCountryCode: 'GB', defaultCurrencyCode: 'GBP',
  ruleset: ruleset().reference, retentionPolicy: ruleset().retentionPolicy,
})
const economic = () => FinanceEconomicAuthoritySchema.parse({ issuer: reference(),
  ledger: { kind: 'native', organizationId: id(1), teamId: id(2), ledgerId: id(4) } })

test('incomplete draft configuration is valid without admitting issuance readiness', () => {
  assert.deepEqual(evaluateFinanceIssuerReadiness(null), { status: 'unconfigured', reasons: ['issuer_not_configured'] })
  const result = evaluateFinanceIssuerReadiness(configuration())
  assert.deepEqual(result, { status: 'unconfigured', reasons: [
    'issuing_country_missing', 'default_currency_missing', 'ruleset_not_configured', 'retention_not_configured',
  ] })
  assert.equal(FinanceIssuerReadinessSchema.safeParse({ status: 'ready', reasons: ['ruleset_unsupported'] }).success, false)
})

test('a complete-looking configuration cannot establish its own ruleset or legal readiness', () => {
  assert.equal(FINANCE_SUPPORTED_ISSUER_RULESETS.length, 0)
  assert.equal(Object.isFrozen(FINANCE_SUPPORTED_ISSUER_RULESETS), true)
  assert.deepEqual(evaluateFinanceIssuerReadiness(filled()), { status: 'unsupported', reasons: ['ruleset_unsupported'] })
  assert.deepEqual(evaluateFinanceIssuerReadiness(filled(), [ruleset()]), { status: 'ready', reasons: [] })
  assert.equal(evaluateFinanceIssuerReadiness({ ...filled(), ruleset: { ...policy('synthetic-rules'), version: 'v2' } },
    [ruleset()]).status, 'unsupported')
})

test('trusted versioned rule admission requires matching country, currency, retention and commercial fields', () => {
  const base = filled()
  const cases = [
    [{ ...base, issuingCountryCode: 'CZ' }, 'ruleset_country_mismatch'],
    [{ ...base, defaultCurrencyCode: 'EUR' }, 'currency_unsupported'],
    [{ ...base, retentionPolicy: policy('another-policy') }, 'retention_policy_mismatch'],
    [{ ...base, retentionPolicy: null }, 'retention_not_configured'],
    [{ ...base, business: configuration().business }, 'issuer_fields_incomplete'],
  ] as const
  for (const [candidate, reason] of cases) {
    const result = evaluateFinanceIssuerReadiness(candidate, [ruleset()])
    if (result.status === 'ready') assert.fail('Incomplete configuration admitted')
    assert.ok(result.reasons.includes(reason))
  }
})

test('issuer configuration rejects copied UOA fields, arbitrary readiness and malformed revisions', () => {
  const base = filled()
  for (const extra of [{ teamLabel: 'Operator team' }, { operatorProfile: { email: 'operator@example.invalid' } },
    { ready: true }, { crmCustomer: { name: 'Customer' } }]) {
    assert.equal(FinanceIssuerConfigurationSchema.safeParse({ ...base, ...extra }).success, false)
  }
  assert.equal(FinanceIssuerConfigurationSchema.safeParse({ ...base,
    business: { ...base.business, operatorEmail: 'operator@example.invalid' } }).success, false)
  for (const configurationVersion of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(FinanceIssuerReferenceSchema.safeParse({ ...reference(), configurationVersion }).success, false)
  }
})

test('economic authority pins immutable scope/issuer/ledger while config revisions can advance', () => {
  const original = economic()
  assert.ok(Object.isFrozen(original))
  assert.ok(Object.isFrozen(original.issuer))
  assert.ok(Object.isFrozen(original.ledger))
  assert.equal(hasSameFinanceEconomicAuthority(original, { ...original,
    issuer: { ...original.issuer, configurationVersion: 2 } }), true)
  assert.equal(hasSameFinanceEconomicAuthority(original, { ...original,
    issuer: { ...original.issuer, issuerId: id(8) } }), false)
  assert.equal(hasSameFinanceEconomicAuthority(original, { ...original,
    ledger: { ...original.ledger, kind: 'native', ledgerId: id(9) } }), false)
  assert.equal(FinanceEconomicAuthoritySchema.safeParse({ ...original,
    ledger: { ...original.ledger, teamId: id(8) } }).success, false)
  assert.equal(FinanceEconomicAuthoritySchema.safeParse({ ...original, customerEmail: 'customer@example.invalid' }).success, false)
})

test('provider authority binding and external books identity cannot alias another economic writer', () => {
  const base = FinanceEconomicAuthoritySchema.parse({ issuer: reference(), ledger: { kind: 'provider',
    organizationId: id(1), teamId: id(2), provider: 'fixture-sales', authorityBindingId: id(5),
    externalOrganizationId: 'books-A' } })
  assert.equal(hasSameFinanceEconomicAuthority(base, base), true)
  assert.equal(FinanceEconomicAuthoritySchema.safeParse({ ...base,
    ledger: { ...base.ledger, externalOrganizationId: 'books-A ' } }).success, false)
  assert.equal(hasSameFinanceEconomicAuthority(base, economic()), false)
  for (const change of [{ authorityBindingId: id(6) }, { externalOrganizationId: 'books-B' }, { provider: 'other' }]) {
    assert.equal(hasSameFinanceEconomicAuthority(base, { ...base, ledger: { ...base.ledger, ...change } }), false)
  }
})
