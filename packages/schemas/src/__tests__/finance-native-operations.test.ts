import assert from 'node:assert/strict'
import test from 'node:test'
import { FinanceNativeIssuerSetupSchema, FinanceNativeIssuerCommercialProfileSchema,
  FinanceNativeRecoveryQuerySchema } from '../finance-native-operations.js'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const setup = () => ({ contractVersion: 1, ledgerId: id(1), key: id(2), expectedConfigurationVersion: 0,
  configuration: { schemaVersion: 1, reference: { organizationId: id(3), teamId: id(4), issuerId: id(5),
    configurationVersion: 1 }, business: { registrations: [], taxRegistrations: [] },
  issuingCountryCode: null, defaultCurrencyCode: null, ruleset: null, retentionPolicy: null },
    commercialProfile: null })

test('issuer setup preserves missing country/currency/legal/VAT facts without inventing defaults', () => {
  const value = setup()
  assert.deepEqual(FinanceNativeIssuerSetupSchema.parse(value), value)
  const profile = FinanceNativeIssuerCommercialProfileSchema.parse({ vatStatus: 'unknown' })
  assert.deepEqual(profile, { vatStatus: 'unknown' })
  assert.equal(Object.hasOwn(profile, 'vatStatusValidFrom'), false)
  assert.equal(Object.hasOwn(profile, 'issuerEstablishedCountryCode'), false)
})
test('issuer setup is strict, versioned, and rejects copied human or caller authority claims', () => {
  for (const extra of [{ actor: { roles: ['owner'] } }, { verified: true }, { email: 'human@example.invalid' }])
    assert.equal(FinanceNativeIssuerSetupSchema.safeParse({ ...setup(), ...extra }).success, false)
  assert.equal(FinanceNativeIssuerSetupSchema.safeParse({ ...setup(), expectedConfigurationVersion: 1 }).success, false)
  assert.equal(FinanceNativeIssuerCommercialProfileSchema.safeParse({ profile: { displayName: 'Human' } }).success, false)
  assert.equal(FinanceNativeIssuerCommercialProfileSchema.safeParse({
    vatStatusValidFrom: '2026-02-30' }).success, false)
  assert.equal(FinanceNativeIssuerCommercialProfileSchema.safeParse({
    vatStatusValidFrom: '2026-11-08', vatStatusValidThrough: '2026-11-07' }).success, false)
})
test('recovery names a namespace/key/action, never a replacement payload or original actor', () => {
  const query = { ledgerId: id(1), key: id(2), action: 'invoice.issue' }
  assert.deepEqual(FinanceNativeRecoveryQuerySchema.parse(query), query)
  for (const extra of [{ actor: id(3) }, { command: setup() }, { retry: true }])
    assert.equal(FinanceNativeRecoveryQuerySchema.safeParse({ ...query, ...extra }).success, false)
})
