import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calculateEuSoutheastPayroll as calculate, euSoutheastPayrollSchemas } from './index.js'

const month = (n: string) => ({ payDate: '2026-' + n + '-28', payPeriod: '2026-' + n })
const common = { currency: 'EUR', ...month('01') }
const bg = { ...common, country: 'BG', gross: '2000', profile: 'resident-private-category-3-full-month',
  economicActivity: '62', occupationGroup: 2, pensionCoverage: 'universal-fund' }
const cy = { ...common, country: 'CY', gross: '3000', profile: 'resident-private-fixed-12-salaries',
  holidayFund: 'approved-exemption', td59: 'salary-si-ghs-only' }
const mt = { ...common, country: 'MT', gross: '2600', profile: 'resident-private-monthly-cumulative-fss',
  birthDate: '1980-02-29', weeklyBasicWage: '559.31', categoryBElection: 'not-applicable',
  fs4Band: 'single', priorMainEmoluments: '0', priorFssWithheld: '0' }

function payslip(facts: unknown) {
  const slip = calculate(facts)
  assert.equal(slip.status, 'calculated', JSON.stringify(slip))
  return slip
}

function check(facts: unknown, expected: string[]) {
  const slip = payslip(facts)
  assert.deepEqual([slip.gross, slip.net, slip.incomeTax, slip.employeeContributions, slip.employerContributions],
    expected)
  function pennies(decimal: string) { return BigInt(decimal.replace('.', '')) }
  for (const [kind, total] of [['incomeTax', slip.incomeTax], ['employeeContribution', slip.employeeContributions],
    ['employerContribution', slip.employerContributions]]) {
    assert.equal(slip.components.filter(c => c.kind === kind).reduce((a, c) => a + pennies(c.amount), 0n),
      pennies(total!))
  }
  assert.equal(pennies(slip.net), pennies(slip.gross) - pennies(slip.incomeTax) - pennies(slip.employeeContributions))
}

function reject(facts: unknown, why: RegExp) {
  const slip = calculate(facts)
  assert.equal(slip.status, 'unsupported')
  assert.match(slip.reason, why)
  assert.deepEqual(Object.keys(slip).sort(), ['reason', 'status'])
}

test('BG category III uses employee funds before income tax and keeps employer accident insurance separate', () => {
  check(bg, ['2000.00', '1551.96', '172.44', '275.60', '378.40'])
  const state = payslip({ ...bg, pensionCoverage: 'state-only' })
  assert.equal(state.components.find(c => c.code === 'pension' && c.kind === 'employeeContribution')?.amount, '175.60')
  assert.equal(state.employeeContributions, '275.60')
})

test('BG applies the correct period cap across the August budget change', () => {
  check({ ...bg, gross: '3000', ...month('07') }, ['3000.00', '2438.11', '270.90', '290.99', '399.53'])
  check({ ...bg, gross: '3000', ...month('08') }, ['3000.00', '2414.75', '268.31', '316.94', '435.16'])
  for (const [n, cap] of [['07', '2111.64'], ['08', '2300.00']] as const) {
    const at = payslip({ ...bg, ...month(n), gross: cap })
    const above = payslip({ ...bg, ...month(n), gross: '5000' })
    assert.deepEqual(at.components.slice(1), above.components.slice(1))
  }
})

test('BG industry minimum, wage minimum and uncertain cent allocations', () => {
  const floor = { ...bg, ...month('08'), occupationGroup: 7, gross: '640', pensionCoverage: 'state-only' }
  assert.deepEqual(payslip(floor).components.slice(1), payslip({ ...floor, gross: '661' }).components.slice(1))
  reject({ ...bg, gross: '620.19' }, /minimum wage/)
  reject({ ...bg, ...month('08'), gross: '700' }, /rounding/)
  reject({ ...bg, economicActivity: '05' }, /economicActivity/)
})

test('CY amounts follow TD59 monthly rounding and both sides of the 2026 SIS ceiling', () => {
  check(cy, ['3000.00', '2491.87', '164.63', '343.50', '462.00'])
  check({ ...cy, gross: '2000' }, ['2000.00', '1771.00', '0.00', '229.00', '308.00'])
  check({ ...cy, gross: '4500' }, ['4500.00', '3464.32', '520.43', '515.25', '693.00'])
  check({ ...cy, gross: '5742' }, ['5742.00', '4234.18', '850.36', '657.46', '884.27'])
  check({ ...cy, gross: '5743' }, ['5743.00', '4234.86', '850.65', '657.49', '884.32'])
  check({ ...cy, gross: '7000' }, ['7000.00', '5075.98', '1233.22', '690.80', '945.91'])
})

test('CY GHS stops on both sides at the annual ceiling; social cohesion continues', () => {
  const capped = { ...cy, gross: '16000', ...month('12') }
  const slip = payslip(capped)
  assert.equal(slip.components.find(c => c.code === 'ghs' && c.kind === 'employeeContribution')?.amount, '106.00')
  assert.equal(slip.components.find(c => c.code === 'ghs' && c.kind === 'employerContribution')?.amount, '116.00')
  assert.equal(slip.components.find(c => c.code === 'socialCohesion')?.amount, '320.00')
  const after = payslip({ ...capped, gross: '20000' })
  assert.deepEqual(after.components.filter(c => c.code === 'ghs').map(c => c.amount), ['0.00', '0.00'])
  reject({ ...cy, gross: '3000.50' }, /whole-euro/)
  reject({ ...cy, holidayFund: 'liable' }, /holidayFund/)
})

test('MT uses the signed FS4 election and cumulative main income, with no refund on a negative difference', () => {
  check(mt, ['2600.00', '2009.28', '367.00', '223.72', '230.44'])
  const march = { ...mt, ...month('03'), priorMainEmoluments: '5200', priorFssWithheld: '733' }
  check(march, ['2600.00', '1953.35', '367.00', '279.65', '288.05'])
  assert.equal(payslip({ ...march, priorFssWithheld: '1800' }).incomeTax, '0.00')
  const tax = (fs4Band: string) => payslip({ ...mt, fs4Band }).incomeTax
  assert.deepEqual(['single', 'married', 'married-one-child', 'married-two-plus', 'parent', 'parent-one-child',
    'parent-two-plus'].map(tax), ['367.00', '271.00', '210.00', '109.00', '342.00', '294.00', '206.00'])
})

test('MT rounds an exact half euro down, weekly Class 1 and maternity before multiplication', () => {
  const boundary = { ...mt, weeklyBasicWage: '229.44', gross: '1030', categoryBElection: 'standard' }
  assert.equal(payslip(boundary).incomeTax, '4.00')
  assert.equal(payslip({ ...boundary, gross: '1030.01' }).incomeTax, '5.00')
  assert.equal(payslip({ ...boundary, weeklyBasicWage: '200', categoryBElection: 'pro-rata' })
    .employeeContributions, '80.00')
  assert.equal(payslip({ ...mt, weeklyBasicWage: '229.45' }).employeeContributions, '91.80')
  assert.equal(payslip({ ...mt, weeklyBasicWage: '559.30' }).employeeContributions, '223.72')
  assert.equal(payslip({ ...mt, weeklyBasicWage: '400.49' }).employerContributions, '165.00')
  const catchingUp = { ...mt, ...month('02'), priorMainEmoluments: '100000' }
  assert.equal(payslip(catchingUp).incomeTax, '1300.00')
  reject({ ...mt, weeklyBasicWage: '229.44' }, /election/)
})

test('Malformed, incomplete or unsupported inputs give reasons and never amounts', () => {
  for (const gross of [0, '0', '01', '3.000', '2e4', '1000\n', '-1']) reject({ ...bg, gross }, /gross/i)
  reject({ ...bg, payDate: '2026-02-30' }, /payDate/)
  reject({ ...bg, payDate: '2027-01-05' }, /2026/)
  reject({ ...cy, currency: 'GBP' }, /currency/)
  reject({ ...mt, priorFssWithheld: '100' }, /Prior/)
  reject({ ...mt, birthDate: '2015-01-01' }, /aged/)
  reject({ ...mt, fs4Band: 'unconfirmed' }, /fs4Band/)
  reject({ ...mt, overtime: true }, /overtime/)
  reject({ ...cy, td59: undefined }, /td59/)
  reject([], /input/)
  for (const schema of Object.values(euSoutheastPayrollSchemas)) assert.ok(schema.shape.profile.description)
})
