import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { createInstance } from 'i18next'
import { LANGUAGES } from '../admin/src/i18n/languages.ts'
import { localizePayrollField, localizePayrollRefusal } from '../admin/src/components/features/finance/payroll/policy-localization.ts'
import { regionalRefusalKeys } from '../admin/src/components/features/finance/payroll/policy-refusal-keys.ts'
import { payrollPolicy } from '../packages/schemas/src/finance-payroll/live/registry.ts'

const countries = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE GB'.split(' ').sort()

function loadPeriods(country) {
  const result = []
  // Traverse every day from the first national policy to the end of the UK tax year.
  for (let date = new Date('2026-01-01'); date <= new Date('2027-04-05'); date.setUTCDate(date.getUTCDate() + 1)) {
    const policy = payrollPolicy(country, date.toISOString().slice(0, 10))
    if (policy) {
      result.push(policy)
      date = new Date(policy.through)
    }
  }
  return result
}
const policies = countries.flatMap(loadPeriods)

test('every EU and UK country has a dated policy, including mid-year revisions', () => {
  assert.deepEqual([...new Set(policies.map(policy => policy.country))].sort(), countries)
  assert.equal(new Set(policies.map(policy => policy.version)).size, 30)
})

for (const { code: locale } of LANGUAGES) {
  test(`${locale} resolves every policy field, choice, attestation and supported refusal without language fallback`, async () => {
    const file = new URL(`../admin/src/i18n/locales/${locale}/payrollPolicy.json`, import.meta.url)
    const catalog = JSON.parse(await readFile(file, 'utf8'))
    assert.deepEqual(Object.keys(catalog.fields).sort(), countries)
    const i18n = createInstance()
    await i18n.init({ lng: locale, fallbackLng: false, resources: { [locale]: { payrollPolicy: catalog } } })
    const t = i18n.getFixedT(locale, 'payrollPolicy')
    for (const { country, version, fields } of policies) {
      for (const field of fields) {
        const result = localizePayrollField(t, country, field)
        const context = `${locale} ${version} ${field.key}`
        const options = field.options ?? (field.kind === 'boolean' ? [true, false] : [])
        assert.deepEqual(result.choices.map(choice => choice.value), options, context)
        assert.deepEqual(result.when, field.when, context)
        for (const text of [result.label, result.help, ...result.choices.map(choice => choice.label)]) {
          assert.ok(typeof text === 'string' && text.trim() && !text.startsWith('fields.'), context)
        }
        assert.notEqual(result.help, result.label, context)
        if (field.kind === 'confirmation') {
          assert.equal(result.choices.length, 1, context)
          assert.equal(Object.hasOwn(result, 'value'), false, context)
        }
      }
    }
    const general = localizePayrollRefusal(t, 'GB', 'Unrecognised diagnostic with private entered values')
    assert.equal(general, catalog.refusals.unsupported_profile)
    for (const [wire, key] of regionalRefusalKeys) {
      assert.ok(catalog.refusals[key], key)
      assert.equal(localizePayrollRefusal(t, '', wire), catalog.refusals[key], wire)
    }
    for (const key of ['unsupported_policy', 'unsupported_frequency', 'unsupported_period',
      'missing_details', 'unconfirmed_earnings', 'invalid_policy_result']) {
      assert.ok(catalog.refusals[key], key)
      assert.equal(localizePayrollRefusal(t, '', key), catalog.refusals[key])
    }
  })
}
