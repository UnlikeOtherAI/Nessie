import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateEuBalticPayroll as calculate, euBalticPayrollInputSchemas } from './index.ts'

const common = { profile: 'resident-single-employer-full-month', payDate: '2026-10-30', currency: 'EUR' }
const ee = { ...common, country: 'EE', gross: '2100', basicExemption: '700', pensionPercent: 2 }
const lv = { ...common, country: 'LV', gross: '1750', taxBookFiled: true, dependants: 0, priorSocialBase: '0' }
const lt = { ...common, country: 'LT', gross: '1400', priorGross: '0', applyNpd: true,
  pensionParticipant: false, contract: 'permanent', accidentGroup: 1 }
const pl = { ...common, country: 'PL', currency: 'PLN', gross: '4806', expenseAllowance: 250,
  pit2Reduction: 300, priorTaxableIncome: '0', priorPensionBase: '0', accidentPercent: '1.67', ppkParticipation: 'none' }

const cents = value => BigInt(value.replace('.', ''))
function admitted(input) {
  const pay = calculate(input)
  assert.equal(pay.status, 'calculated')
  assert.equal(pay.policyVersion, input.country + '-2026-monthly-v1')
  const sum = kind => pay.components.filter(line => line.kind === kind).reduce((n, line) => n + cents(line.amount), 0n)
  assert.equal(sum('employee'), cents(pay.employeeContributions))
  assert.equal(sum('employer'), cents(pay.employerContributions))
  assert.equal(sum('tax'), cents(pay.incomeTax))
  assert.equal(cents(pay.gross), cents(pay.net) + sum('tax') + sum('employee'))
  assert.equal(cents(pay.employerCost), cents(pay.gross) + sum('employer'))
  return pay
}

function amounts(input, expected) {
  const pay = admitted(input)
  assert.deepEqual([pay.net, pay.incomeTax, pay.employeeContributions, pay.employerContributions], expected)
}

function rejected(input) {
  const response = calculate(input)
  assert.equal(response.status, 'unsupported')
  assert.ok(response.reason)
  assert.deepEqual(Object.keys(response).sort(), ['reason', 'status'])
}

test('EE EMTA TSD annex 1 examples 1 and 3, including the employer floor', () => {
  amounts(ee, ['1733.03', '291.37', '75.60', '709.80'])
  amounts({ ...ee, gross: '600' }, ['578.40', '0.00', '21.60', '297.18'])
})

test('EE verifies elections and rounds a half-cent employer tax upwards', () => {
  for (const pensionPercent of [0, 2, 4, 6]) {
    const result = admitted({ ...ee, gross: '1000.50', pensionPercent, basicExemption: '0' })
    const line = code => result.components.find(item => item.code === code).amount
    assert.equal(line('socialTax'), '330.17')
    assert.equal(line('fundedPension'), ['0.00', '20.01', '40.02', '60.03'][pensionPercent / 2])
  }
  rejected({ ...ee, basicExemption: '700.01' })
  rejected({ ...ee, pensionPercent: 3 })
})

test('LV both VID net wage examples and the employer risk duty', () => {
  amounts(lv, ['1307.11', '259.14', '183.75', '413.19'])
  amounts({ ...lv, dependants: 1 }, ['1370.86', '195.39', '183.75', '413.19'])
  assert.equal(admitted({ ...lv, taxBookFiled: false }).incomeTax, '399.39')
  assert.equal(admitted({ ...lv, gross: '780', dependants: 1 }).incomeTax, '0.00')
  rejected({ ...lv, taxBookFiled: false, dependants: 1 })
  admitted({ ...lv, priorSocialBase: '103550.00' })
  rejected({ ...lv, priorSocialBase: '103550.01' })
  rejected({ ...lv, gross: '779.99' })
})

test('LT VMI 1400 euro NPD example and Sodra employer tariffs', () => {
  amounts(lt, ['972.19', '154.81', '273.00', '24.78'])
  amounts({ ...lt, applyNpd: false, pensionParticipant: true, contract: 'fixed-term', accidentGroup: 2 },
    ['805.00', '280.00', '315.00', '39.76'])
  for (const [group, expected] of [[1, '24.78'], [2, '29.68'], [3, '32.62'], [4, '42.42']]) {
    assert.equal(admitted({ ...lt, accidentGroup: group }).employerContributions, expected)
  }
})

test('LT monthly minimum, NPD cut-off, and first annual band', () => {
  assert.equal(admitted({ ...lt, gross: '1153' }).incomeTax, '81.20')
  assert.equal(admitted({ ...lt, gross: '2677.49' }).incomeTax, '535.50')
  admitted({ ...lt, priorGross: '81837.40' })
  rejected({ ...lt, priorGross: '81837.41' })
  rejected({ ...lt, gross: '1152.99' })
})

test('PL 2026 minimum salary, including independent ZUS and whole-zloty PIT rounding', () => {
  amounts(pl, ['3605.85', '168.00', '1032.15', '984.28'])
  assert.equal(admitted({ ...pl, pit2Reduction: 100 }).incomeTax, '368.00')
  assert.equal(admitted({ ...pl, expenseAllowance: 300 }).incomeTax, '162.00')
  rejected({ ...pl, gross: '4805.99' })
  rejected({ ...pl, ppkParticipation: 'enrolled' })
})

test('PL income band crossing and pension/disability cap leave other ZUS bases intact', () => {
  // 1000 PLN in the 12% band, then 2897 PLN at 32%, less the 300 PLN election.
  assert.equal(admitted({ ...pl, priorTaxableIncome: '119000', priorPensionBase: '150000' }).incomeTax, '747.00')
  assert.equal(admitted({ ...pl, priorTaxableIncome: '120000', priorPensionBase: '150000' }).incomeTax, '947.00')
  const capped = admitted({ ...pl, priorTaxableIncome: '220000', priorPensionBase: '281600' })
  const line = code => capped.components.find(item => item.code === code).amount
  assert.equal(line('employeePension'), '97.60')
  assert.equal(line('employeeDisability'), '15.00')
  assert.equal(line('accident'), '80.26')
  assert.equal(line('sickness'), '117.75')
  assert.equal(line('labourAndSolidarityFunds'), '117.75')
  rejected({ ...pl, priorTaxableIncome: '119000.53', priorPensionBase: '150000' })
})

test('invalid dates, currencies, decimals, missing or additional fields return no partial amounts', () => {
  for (const invalid of [null, [], {}, { ...ee, gross: 2100 }, { ...lv, employeeAge: 69 },
    { ...lt, priorGross: undefined }, { ...pl, currency: 'EUR' }, { ...ee, country: 'IE' },
    { ...ee, profile: 'pensioner' }, { ...ee, gross: '1e3' }, { ...ee, gross: '-20' },
    { ...ee, gross: '1000.005' }, { ...ee, gross: '123\n' }, { ...ee, payDate: '2026-02-29' },
    { ...ee, payDate: '2026-02-28\n' }, { ...lv, payDate: '2025-12-31' }, { ...pl, payDate: '2027-01-01' }]) {
    rejected(invalid)
  }
  admitted({ ...ee, payDate: '2026-01-01' })
  admitted({ ...ee, payDate: '2026-12-31' })
})

test('the field catalogue gives callers the exact required fields, choices and attestation', () => {
  for (const input of [ee, lv, lt, pl]) {
    const schema = euBalticPayrollInputSchemas[input.country]
    assert.equal(schema.additionalProperties, false)
    assert.deepEqual([...schema.required].sort(), Object.keys(input).sort())
    assert.equal(schema.properties.profile.const, input.profile)
    assert.match(schema.properties.profile.description, /I confirm/)
    assert.equal(schema.properties.currency.const, input.currency)
    for (const field of schema.required) {
      const { [field]: omitted, ...incomplete } = input
      assert.notEqual(omitted, undefined)
      rejected(incomplete)
    }
  }
  rejected({ ...lv, payDate: '2026-01-30', priorSocialBase: '1' })
  rejected({ ...lt, payDate: '2026-01-30', priorGross: '1' })
  rejected({ ...pl, payDate: '2026-01-30', priorTaxableIncome: '1' })
})
