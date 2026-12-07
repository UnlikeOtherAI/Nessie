import assert from 'node:assert/strict'
import test from 'node:test'
import { AccountantPackageModelSchema, effectiveAccountantModels, internalAccountantPackage } from '../finance-accountant-package.js'

const registrations = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE GB'.split(' ').sort()

test('every EU and UK registration includes the shared records, national working papers and cited applicability', () => {
  const packages = effectiveAccountantModels('2026-11').filter(model => model.country !== null)
  assert.deepEqual(packages.map(model => model.country).sort(), registrations)
  for (const model of packages) {
    assert.equal(model.id, 'accountant-' + model.country?.toLowerCase())
    assert.ok(model.originals)
    assert.deepEqual(model.parts.slice(0, internalAccountantPackage.parts.length), internalAccountantPackage.parts)
    const schedules = model.parts.slice(internalAccountantPackage.parts.length)
    assert.ok(schedules.length > 0)
    assert.ok(schedules.every(part => part.filename.startsWith(model.country!.toLowerCase() + '-')))
    assert.ok(model.accountantReview?.length)
    assert.equal(new Set(model.accountantReview.map(item => item.id)).size, model.accountantReview.length)
    assert.doesNotThrow(() => AccountantPackageModelSchema.parse(model))
  }
})

test('a month outside the researched period retains the internal handoff', () => {
  for (const month of ['2025-12', '2027-01'])
    assert.deepEqual(effectiveAccountantModels(month).map(model => model.id), [internalAccountantPackage.id])
  for (const month of ['2026-01', '2026-12'])
    assert.equal(effectiveAccountantModels(month).filter(model => model.country !== null).length, registrations.length)
})
