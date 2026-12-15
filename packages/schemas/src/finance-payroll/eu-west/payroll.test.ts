import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateEuWestPayroll, euWestPayrollSchemas } from './index.js'

const base = {
  payDate: '2026-01-30', currency: 'EUR', ordinaryMonth: true, domesticEmployment: true, ordinaryPayOnly: true,
}
const fr = {
  ...base, country: 'FR', gross: '7000', regime: 'general-non-cadre-cdi', location: 'metropolitan-outside-alsace-moselle',
  firstPayrollThisYear: true, smallEmployer: true, pension: 'agirc-arrco-standard-60-40',
  healthCover: 'valid-mutuelle-waiver-no-premiums', noReliefs: true, noOtherDues: true, atMpRate: '1.2', pasRate: '7.5',
}
const be = {
  ...base, country: 'BE', gross: '7000', regime: 'dmfa-010-495-cp200', household: 'joint-assessment-spouse-earned-net-over-290',
  noTaxAdjustments: true, smallEmployer: true, confirmedCodes: true, owes852: false, owes859: true,
  accidentInsurance: '35.00', steadyQuarter: true,
}
const nl = {
  ...base, country: 'NL', gross: '2736.02', regime: 'white-monthly-resident-under-aow', firstInsurancePeriod: true,
  fullInsurance: true, wageTaxCredit: true, awf: 'low', aof: 'low', whkRate: '1.31', noWhkRecovery: true, noAdditionalDues: true,
}
const lu = {
  ...base, country: 'LU', gross: '8000', regime: 'principal-card-monthly-scale', taxClass: '1', cardDeduction: '50',
  hoursReported: 173, mutualityClass: '1', accidentFactor: '0.85', occupationalHealth: 'service-de-sante-multisectoriel',
  noAdjustments: true, noOtherTaxEntries: true,
}
function calc(input: unknown) {
  const result = calculateEuWestPayroll(input)
  assert.equal(result.status, 'calculated')
  return result
}
function rejected(input: unknown, reason: RegExp) {
  const result = calculateEuWestPayroll(input)
  assert.equal(result.status, 'unsupported')
  assert.deepEqual(Object.keys(result).sort(), ['reason', 'status'])
  assert.match(result.reason, reason)
}

for (const [input, totals] of [
  [fr, ['7000.00', '5134.53', '432.48', '1432.99', '2946.83']],
  [be, ['7000.00', '3880.16', '2153.30', '966.54', '1841.00']],
  [nl, ['2736.02', '2454.10', '281.92', '0.00', '462.94']],
  [lu, ['8000.00', '5168.56', '1804.90', '1026.54', '997.80']],
] as const) {
  test(`${input.country} calculates the admitted monthly payslip and reconciles the ledger`, () => {
    const r = calc(input)
    assert.deepEqual([r.gross, r.net, r.incomeTax, r.employeeContributions, r.employerContributions], totals)
    const minor = (s: string) => BigInt(s.replace('.', ''))
    for (const category of ['incomeTax', 'employeeContributions', 'employerContributions'] as const) {
      assert.equal(r.components.filter(line => line.category === category).reduce((a, l) => a + minor(l.amount), 0n),
        minor(r[category]))
    }
    assert.equal(minor(r.net), minor(r.gross) - minor(r.incomeTax) - minor(r.employeeContributions))
    assert.ok(r.policyVersion.startsWith(input.country))
  })
}

test('French rates and caps apply separately to the full wage, ceiling and excess', () => {
  const r = calc(fr)
  const line = (code: string, category: string) =>
    r.components.find(l => l.code === code && l.category === category)?.amount
  assert.equal(line('old-age-capped', 'employeeContributions'), '276.35')
  assert.equal(line('agirc-arrco-t2', 'employerContributions'), '387.85')
  assert.equal(line('social-dialogue', 'employerContributions'), '1.12')
  assert.equal(calc({ ...fr, pasRate: '0' }).incomeTax, '0.00')
  rejected({ ...fr, pasRate: '1.25' }, /pasRate/)
  rejected({ ...fr, atMpRate: '0' }, /occupational/)
  rejected({ ...fr, gross: '6499.99' }, /6,500/)
})

test('Belgian sector notices affect only employer contributions and Q2 requires a different rate file', () => {
  assert.equal(calc({ ...be, owes852: true }).employerContributions, '1848.00')
  rejected({ ...be, owes859: false }, /859/)
  assert.equal(calc({ ...be, payDate: '2026-03-31' }).net, '3880.16')
  rejected({ ...be, payDate: '2026-04-01' }, /Q1/)
  rejected({ ...be, accidentInsurance: '0' }, /accidentInsurance/)
})

test('Dutch white monthly table uses the lower row and the selected credit column', () => {
  // Handboek Loonheffingen §9.3.2 example 3 uses row EUR 2,497.50 for EUR 2,500.
  assert.equal(calc({ ...nl, gross: '2500' }).incomeTax, '186.00')
  assert.equal(calc({ ...nl, gross: '2740.49' }).incomeTax, '281.92')
  assert.equal(calc({ ...nl, wageTaxCredit: false }).incomeTax, '978.08')
  assert.notEqual(calc({ ...nl, gross: '2740.50' }).incomeTax, '281.92')
  assert.equal(calc({ ...nl, awf: 'high', aof: 'high' }).employerContributions, '636.95')
  rejected({ ...nl, firstInsurancePeriod: false }, /firstInsurancePeriod/)
})

test('Luxembourg honours the June allowance, card class, hours and salary credit boundary', () => {
  assert.equal(calc({ ...lu, payDate: '2026-05-31' }).employeeContributions, '1026.54')
  assert.equal(calc({ ...lu, payDate: '2026-06-01' }).employeeContributions, '1026.30')
  assert.equal(calc({ ...lu, taxClass: '2' }).incomeTax, '835.40')
  assert.equal(calc({ ...lu, taxClass: '1a' }).incomeTax, '1598.00')
  rejected({ ...lu, hoursReported: 149 }, /hoursReported/)
  rejected({ ...lu, gross: '6666.99' }, /salary-credit/)
  rejected({ ...lu, cardDeduction: '9999' }, /semi-net/)
})

test('each country rejects unspecified or invalid facts without calculating any money', () => {
  for (const sample of [fr, be, nl, lu]) {
    rejected({ ...sample, payDate: '2025-12-31' }, /payDate/)
    rejected({ ...sample, payDate: '2026-02-29' }, /payDate/)
    rejected({ ...sample, payDate: '2026-01-30\n' }, /payDate/)
    rejected({ ...sample, currency: 'USD' }, /currency/)
    rejected({ ...sample, overtime: '100' }, /overtime/)
    rejected({ ...sample, gross: 3000 }, /gross/)
    rejected({ ...sample, gross: '3000.001' }, /gross/)
    rejected({ ...sample, ordinaryPayOnly: false }, /ordinaryPayOnly/)
    rejected({ ...sample, regime: undefined }, /regime/)
  }
  rejected({ ...nl, country: 'DE' }, /country/)
  assert.match(euWestPayrollSchemas.NL.shape.noWhkRecovery.description ?? '', /WGA/)
})
