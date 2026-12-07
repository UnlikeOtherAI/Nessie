import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateEuDanubePayroll as calculate, euDanubePayrollFields } from './index.ts'

const ordinary = {
  employment: 'resident-domestic-insured-full-time', payType: 'sole-regular-monthly-base-salary',
  payDate: '2026-04-10', earningsMonth: '2026-03', employerRelief: 'none', otherAdjustments: 'none',
}
const hu = {
  ...ordinary, country: 'HU', currency: 'HUF', gross: '800000', wageFloor: 'general',
  personalRelief: 'none', employerRegime: 'ordinary-szocho-no-rehabilitation-levy',
}
const si = {
  ...ordinary, country: 'SI', currency: 'EUR', gross: '2500', contract: 'indefinite-after-first-two-years',
  personalRelief: 'general-only', employerRegime: 'standard-private', ozpPayer: 'main-employer',
}
const hr = {
  ...ordinary, country: 'HR', currency: 'EUR', gross: '2213.00', taxMunicipality: 'Zagreb',
  pensionPillars: 'I-and-II', taxCard: 'full-basic-only', annualAdjustment: 'none',
  annualPensionCap: 'not-reached-this-payment',
}
const ro = {
  ...ordinary, country: 'RO', currency: 'RON', gross: '8000', workConditions: 'normal',
  personalRelief: 'age-27-plus-no-dependants-or-other-deductions',
  camBasis: 'only-insured-payroll-base', minimumWageExemption: 'inapplicable',
}

function amounts(input, gross, net, tax, employee, employer) {
  const result = calculate(input)
  assert.equal(result.status, 'calculated', result.reason)
  assert.deepEqual([result.gross, result.net, result.incomeTax, result.employeeContributions,
    result.employerContributions], [gross, net, tax, employee, employer])
  assert.equal(result.policyVersion, input.country + '-ordinary-monthly-2026-v1')
  const cents = value => {
    const [whole, fraction = ''] = value.split('.')
    return BigInt(whole + fraction.padEnd(2, '0'))
  }
  for (const [kind, total] of [
    ['incomeTax', tax], ['employeeContribution', employee], ['employerContribution', employer],
  ]) {
    const sum = result.components.filter(c => c.kind === kind).reduce((sum, c) => sum + cents(c.amount), 0n)
    assert.equal(sum, cents(total))
  }
  assert.equal(cents(gross) - cents(tax) - cents(employee), cents(net))
  return result
}

function refused(input) {
  const result = calculate(input)
  assert.deepEqual(Object.keys(result).sort(), ['reason', 'status'])
  assert.equal(result.status, 'unsupported')
  assert.ok(result.reason.length)
}

test('HU standard withholding, contribution rounding and NAV monthly under-25 limit', () => {
  amounts(hu, '800000', '532000', '120000', '148000', '104000')
  amounts({ ...hu, personalRelief: 'full-under-25-only' }, '800000', '639365', '12635', '148000', '104000')
  const cap = { ...hu, gross: '715765', personalRelief: 'full-under-25-only' }
  assert.equal(calculate(cap).incomeTax, '0')
  assert.equal(calculate({ ...cap, personalRelief: 'none' }).incomeTax, '107365')
  assert.equal(calculate({ ...hu, gross: '400010' }).incomeTax, '60002')
  for (const [wageFloor, floor] of [['general', 322800], ['qualified', 373200]]) {
    assert.equal(calculate({ ...hu, wageFloor, gross: String(floor) }).status, 'calculated')
    refused({ ...hu, wageFloor, gross: String(floor - 1) })
  }
})

test('SI main employer uses FURS monthly bands and separately rounded REK-O components', () => {
  amounts(si, '2500.00', '1594.83', '288.31', '616.86', '427.50')
  amounts({ ...si, gross: '1521.62' }, '1521.62', '1023.86', '106.90', '390.86', '260.19')
  for (const [gross, tax] of [['4000', '601.61'], ['8000', '1669.76'], ['12000', '3074.43']]) {
    assert.equal(calculate({ ...si, gross }).incomeTax, tax)
  }
  refused({ ...si, gross: '1521.61' })
})

test('SI insurance floor follows payment date and OZP follows the month worked', () => {
  amounts({ ...si, earningsMonth: '2026-01', payDate: '2026-02-10', gross: '1481.88' },
    '1481.88', '1000.04', '102.36', '379.48', '253.40')
  refused({ ...si, earningsMonth: '2026-02', payDate: '2026-03-10', gross: '1481.88' })
  amounts({ ...si, earningsMonth: '2026-02', payDate: '2026-03-10' },
    '2500.00', '1596.45', '288.88', '614.67', '427.50')
})

test('HR reproduces the Ministry of Economy Zagreb payslip and its half-cent health premium', () => {
  amounts(hr, '2213.00', '1501.21', '269.19', '442.60', '365.15')
  amounts({ ...hr, taxMunicipality: 'Ivanić-Grad' }, '2213.00', '1524.62', '245.78', '442.60', '365.15')
})

test('HR applies the pension reduction only to pillar I and switches at the local monthly band', () => {
  amounts({ ...hr, gross: '1050' }, '1050.00', '799.24', '59.51', '191.25', '173.25')
  assert.equal(calculate({ ...hr, gross: '1300' }).employeeContributions, '260.00')
  assert.equal(calculate({ ...hr, gross: '7000' }).incomeTax, '1150.00')
  assert.equal(calculate({ ...hr, gross: '8000' }).incomeTax, '1414.00')
  assert.equal(calculate({ ...hr, gross: '8000', taxMunicipality: 'Ivanić-Grad' }).incomeTax, '1298.00')
  refused({ ...hr, gross: '11958.01' })
  refused({ ...hr, taxMunicipality: 'Split' })
})

test('RO D112 withholding and single-base employer CAM, including the July change', () => {
  amounts(ro, '8000', '4680', '520', '2800', '180')
  const minimum = { ...ro, minimumWageExemption: 'eligible-full-month' }
  amounts({ ...minimum, gross: '4050', earningsMonth: '2026-06', payDate: '2026-07-10' },
    '4050', '2574', '163', '1313', '84')
  amounts({ ...minimum, gross: '4325', earningsMonth: '2026-07', payDate: '2026-08-10' },
    '4325', '2699', '182', '1444', '93')
  refused({ ...ro, gross: '4050' })
  refused({ ...minimum, gross: '5000' })
  refused({ ...ro, gross: '4051' })
  assert.equal(calculate({ ...ro, gross: '4250' }).components.find(c => c.code === 'basicDeduction').amount, '729')
  assert.equal(calculate({ ...ro, gross: '6050' }).status, 'calculated')
  assert.equal(calculate({ ...ro, gross: '6051' }).status, 'calculated')
  refused({ ...ro, gross: '4326', earningsMonth: '2026-07', payDate: '2026-08-10' })
})

test('all policy fields require explicit values. Extra, unknown and out-of-period facts return no amounts', () => {
  for (const input of [hu, si, hr, ro]) {
    assert.deepEqual(Object.keys(input).sort(), Object.keys(euDanubePayrollFields[input.country]).sort())
    for (const key of Object.keys(input)) {
      const incomplete = { ...input }
      delete incomplete[key]
      refused(incomplete)
    }
    for (const change of [
      { gross: 8000 }, { gross: '10000\n' }, { gross: '10000.001' }, { currency: 'USD' }, { bonus: '10' },
      { payDate: '2026-02-30' }, { payDate: '2027-01-10' }, { earningsMonth: '2026-01' },
      { earningsMonth: '2026-05' }, { employerRelief: 'hiring-credit' }, { payType: 'annual-bonus' },
    ]) refused({ ...input, ...change })
  }
  refused({ ...hu, gross: '1000000.50' })
  refused({ ...ro, gross: '10000.50' })
  refused({ country: 'constructor' })
  refused(null)
})
