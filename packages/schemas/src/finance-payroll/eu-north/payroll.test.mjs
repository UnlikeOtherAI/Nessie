import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calculateEuNorthPayroll as calculate, euNorthPayrollSchemas } from './index.ts'

const base = { payDate: '2026-09-30', domesticEmployment: true, cashSalaryOnly: true, noOtherDeductions: true }
const dk = {
  ...base, country: 'DK', currency: 'DKK', payFrequency: 'monthly', privateSectorAtpA: true, taxRounding: 'ore',
  gross: '28961', employeePension: '500', employerPension: '1000', birthYear: 1980, atpHours: 160,
  cardEffectiveFrom: '2026-01-01', card: 'main', availableAllowance: '5000', withholdingPercent: 45,
  employerAllocations: {
    aub: '235.08', aes: '30', barsel: '183.33', financing: '27.33', holidayFundAdmin: '1.67',
    feriekontoAdmin: '0', apprenticeshipAub: '0', accidentInsurance: '80',
  },
}
const se = {
  ...base, country: 'SE', currency: 'SEK', payFrequency: 'monthly', birthYear: 1985, gross: '30000',
  primaryIncomeColumnOne: true, taxTable: 32, fullEmployerRate: true, wholeMonthlyWage: true,
  noPriorUnassessedPay: true, noOccupationalPremiums: true, employerMonthBaseBefore: '0',
}
const fi = {
  ...base, country: 'FI', currency: 'EUR', payFrequency: 'monthly', privateSectorTyel: true, nonOwner: true,
  ageThroughoutMonth: 40, fullMonthlyWage: true, cardEffectiveFrom: '2026-01-01',
  gross: '4000', cardCeiling: '50000', priorCardWages: '16000', basePercent: '19', additionalPercent: '40',
  employerPriorAnnualWages: '100000', employerPensionPercent: '17.50', accidentPercent: '0.8', groupLifePercent: '0.06',
}
const ie = {
  ...base, country: 'IE', currency: 'EUR', payFrequency: 'weekly', ordinaryClassA: true, regularPayWeek: true,
  rpnEffectiveFrom: '2026-01-01', taxBasis: { basis: 'week-1' }, gross: '850', payeCutoff: '846.16', taxCredit: '76.92',
  usc: { mode: 'standard', firstCutoff: '231', secondCutoff: '551.92', thirdCutoff: '1347' },
  myFutureFund: 'no-contribution', noPayrolledPension: true,
}
function computed(input) {
  const output = calculate(input)
  assert.equal(output.status, 'calculated', JSON.stringify(output))
  for (const category of ['incomeTax', 'employeeContributions', 'employerContributions']) {
    const entries = output.components.filter(c => c.category === category)
    const sum = entries.reduce((t, c) => t + BigInt(c.amount.replace('.', '')), 0n)
    assert.equal(BigInt(output[category].replace('.', '')), sum)
  }
  return output
}
function component(input, category, code) {
  return computed(input).components.find(c => c.code === code && c.category === category)?.amount
}
function rejected(input) {
  const output = calculate(input)
  assert.deepEqual(Object.keys(output).sort(), ['reason', 'status'])
  assert.equal(output.status, 'unsupported')
  assert.ok(output.reason.length)
}
test('DK reproduces the SKAT example AM and A-tax bases using the 2026 ATP share', () => {
  const r = computed(dk)
  assert.equal(component(dk, 'incomeTax', 'amBidrag'), '2268.96')
  assert.equal(component(dk, 'incomeTax', 'aTax'), '9491.87')
  assert.equal(r.net, '16601.17')
  assert.equal(r.employerContributions, '1755.41')
  for (const [hours, share] of [[38.99, '0.00'], [39, '33.00'], [77.99, '33.00'], [78, '66.00'], [117, '99.00']]) {
    assert.equal(component({ ...dk, atpHours: hours }, 'employeeContributions', 'atp'), share)
  }
  assert.equal(component({ ...dk, availableAllowance: '99000' }, 'incomeTax', 'aTax'), '0.00')
  rejected({ ...dk, card: 'secondary' })
  rejected({ ...dk, birthYear: 2009 })
  rejected({ ...dk, employerAllocations: {} })
})
test('SE official table 32, column 1, boundaries and employer rate-group rounding', () => {
  const r = computed(se)
  assert.equal(r.incomeTax, '5703.00')
  assert.equal(r.net, '24297.00')
  assert.equal(r.employerContributions, '9426.00')
  assert.equal(computed({ ...se, gross: '29801' }).incomeTax, r.incomeTax)
  assert.notEqual(computed({ ...se, gross: '30001' }).incomeTax, r.incomeTax)
  assert.equal(computed({ ...se, gross: '80000' }).incomeTax, '25944.00')
  assert.equal(computed({ ...se, taxTable: 29, gross: '2000' }).incomeTax, '0.00')
  assert.equal(computed({ ...se, taxTable: 29, gross: '2001' }).incomeTax, '150.00')
  assert.equal(computed({ ...se, gross: '1001', employerMonthBaseBefore: '2' }).employerContributions, '315.00')
  rejected({ ...se, gross: '80001' })
  rejected({ ...se, gross: '5000.10' })
  rejected({ ...se, fullEmployerRate: false })
  rejected({ ...se, birthYear: 2004 })
})
test('FI card ceiling and employer unemployment threshold split independently', () => {
  const r = computed(fi)
  assert.equal(r.net, '2912.40')
  assert.equal(r.employeeContributions, '327.60')
  assert.equal(r.employerContributions, '823.20')
  const crossing = { ...fi, priorCardWages: '49000', employerPriorAnnualWages: '2508500' }
  assert.equal(computed(crossing).incomeTax, '1390.00')
  assert.equal(component(crossing, 'employerContributions', 'unemployment'), '40.00')
  assert.equal(computed({ ...fi, gross: '71.72' }).incomeTax, '13.63')
  rejected({ ...fi, gross: '71.71' })
  rejected({ ...fi, employerPensionPercent: undefined })
  rejected({ ...fi, employerPriorAnnualWages: '0', priorCardWages: '0', gross: '1500' })
})
test('IE Revenue Week 1 PAYE example and DSP credit, employer threshold and October transition', () => {
  const r = computed(ie)
  assert.equal(component(ie, 'incomeTax', 'paye'), '93.85')
  assert.equal(component(ie, 'incomeTax', 'usc'), '16.50')
  assert.equal(r.employeeContributions, '35.70')
  assert.equal(r.employerContributions, '95.63')
  assert.equal(r.net, '703.95')
  assert.equal(component({ ...ie, gross: '400' }, 'incomeTax', 'paye'), '3.08')
  for (const [gross, prsi] of [['352', '0.00'], ['352.01', '2.78'], ['424', '17.81'], ['424.01', '17.81']]) {
    assert.equal(component({ ...ie, gross }, 'employeeContributions', 'prsi'), prsi)
  }
  const oct = { ...ie, payDate: '2026-10-01' }
  assert.equal(component({ ...oct, gross: '377' }, 'employeeContributions', 'prsi'), '8.57')
  assert.equal(component({ ...oct, gross: '552' }, 'employerContributions', 'prsi'), '50.51')
  assert.equal(component({ ...oct, gross: '552.01' }, 'employerContributions', 'prsi'), '62.93')
  assert.equal(component({ ...oct, gross: '352' }, 'employerContributions', 'prsi'), '32.21')
  assert.equal(component({ ...oct, myFutureFund: 'contribute' }, 'employeeContributions', 'myFutureFund'), '12.75')
  rejected({ ...oct, gross: '37.99' })
  rejected({ ...ie, myFutureFund: undefined })
})
test('IE cumulative RPN uses prior deductions and the actual allocated credits and bands', () => {
  const cumulative = {
    ...ie, gross: '400', payeCutoff: '1200', taxCredit: '100', usc: { mode: 'exempt' },
    taxBasis: { basis: 'cumulative', priorPayePay: '900', priorUscPay: '900', priorPaye: '130', priorUsc: '0' },
  }
  assert.equal(computed(cumulative).incomeTax, '50.00')
  rejected({ ...cumulative, taxBasis: { ...cumulative.taxBasis, priorPaye: '200' } })
  rejected({ ...ie, usc: { ...ie.usc, firstCutoff: '600' } })
})
test('Input schemas and runtime reject malformed dates, wrong currencies and unexplained deductions', () => {
  for (const input of [dk, se, fi, ie]) {
    assert.ok(euNorthPayrollSchemas[input.country].safeParse(input).success)
    for (const override of [
      { payDate: '2026-02-29' }, { payDate: '2025-12-01' }, { currency: 'USD' }, { gross: '2.001' },
      { gross: '1e3' }, { gross: '42\n' }, { gross: '-3' }, { gross: 1200 }, { bonus: '100' },
      { noOtherDeductions: false },
    ]) rejected({ ...input, ...override })
  }
  for (const input of [null, [], 0, {}, { country: 'GB' }]) rejected(input)
})
