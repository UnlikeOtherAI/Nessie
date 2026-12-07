import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateEuSouthPayroll, euSouthPayrollInputSchemas } from '../finance-payroll/eu-south/index.js'

const month = {
  currency: 'EUR', payDate: '2026-06-30', frequency: 'monthly', payKind: 'ordinary-same-month',
  otherPay: false, otherDeductions: false, contributionRelief: false,
}
const es = {
  ...month, country: 'ES', gross: '3000', residence: 'ES-MD', workRegion: 'ES-MD', sector: 'CNAE-62',
  accidentTariff: 'CNAE-62', contributionGroup: 2, contract: 'permanent-full-time',
  salarySchedule: '12-equal-including-extras', fixedFullYearPay: true, ageAtYearEnd: 40,
  familySituation: 'modelo-145-situation-3', qualifyingRelatives: 0, disability: false,
  maintenancePayments: false, geographicMobility: false, specialTaxRegime: false, rateRegularisation: false,
}
const pt = {
  ...month, country: 'PT', gross: '3000.00', residence: 'PT-mainland', workRegion: 'PT-mainland',
  sector: 'private-for-profit-software', insuranceClass: 'general-11-23.75', accidentInsurancePremium: '12.50',
  fgctPaymentDue: false, salarySchedule: '14-separate', fullTime: true, household: 'married-two-earners',
  dependants: 2, disabledDependants: 1, disabilityMultiplier: 1, employeeDisability: false, specialTaxRegime: false,
}
const it = {
  ...month, country: 'IT', gross: '2400.00', residence: 'IT', workCountry: 'IT', sector: 'private-household',
  contract: 'CCNL-domestic-indefinite-non-live-in', salarySchedule: '13-separate', insuranceClass: 'INPS-with-CUAF',
  contributionIncentiveForRetirementDeferral: false, collectEmployeeShare: true, hourlyGross: '15.00',
  paidHours: 160, minimumWeeklyHours: 40, additionalContractContributions: false,
}
const gr = {
  ...month, country: 'GR', gross: '1500', residence: 'GR', workCountry: 'GR', sector: 'private-office',
  contract: 'permanent-full-time', insurancePackage: 'KPK-101', oeeInsured: true,
  salarySchedule: '14-equivalents-separate', onlyEmployer: true, pensioner: false, ageAtYearEnd: 45,
  dependentChildren: 4, expectedAnnualTaxablePay: '18300.00', specialTaxRegime: false,
}

function result(input: unknown) {
  const answer = calculateEuSouthPayroll(input)
  assert.equal(answer.status, 'calculated', answer.status === 'unsupported' ? answer.reason : undefined)
  return answer
}
function rejects(input: unknown) {
  const answer = calculateEuSouthPayroll(input)
  assert.equal(answer.status, 'unsupported')
  assert.deepEqual(Object.keys(answer).sort(), ['reason', 'status'])
  assert.ok(answer.reason)
}

test('ES monthly components reconcile and the AEAT rate truncates to 18.35%', () => {
  const r = result(es)
  assert.deepEqual([r.gross, r.net, r.incomeTax, r.employeeContributions, r.employerContributions],
    ['3000.00', '2254.50', '550.50', '195.00', '964.50'])
  assert.deepEqual(r.components.map(({ name, amount }) => [name, amount]), [
    ['irpfWithholding', '550.50'], ['commonContingencies', '141.00'], ['unemployment', '46.50'],
    ['training', '3.00'], ['mei', '4.50'], ['commonContingencies', '708.00'], ['unemployment', '165.00'],
    ['training', '18.00'], ['fogasa', '6.00'], ['mei', '22.50'], ['occupationalTemporaryDisability', '24.00'],
    ['occupationalPermanentDisabilityAndDeath', '21.00'],
  ])
  assert.equal(result({ ...es, payDate: '2026-09-09' }).policyVersion, 'es-madrid-2026-01-v1')
  assert.equal(result({ ...es, payDate: '2026-09-10' }).policyVersion, 'es-madrid-2026-09-v1')
  assert.equal(result({ ...es, payDate: '2026-09-30', gross: '4000' }).incomeTax, '876.00')
  rejects({ ...es, gross: '5101.21' })
  rejects({ ...es, gross: '3099.99' })
  rejects({ ...es, rateRegularisation: true })
  rejects({ ...es, absence: true })
})

test('PT reproduces the 2026 AT worked example and applies article 99-E to its EUR 577.87 result', () => {
  const r = result(pt)
  assert.deepEqual([r.gross, r.net, r.incomeTax, r.employeeContributions, r.employerContributions],
    ['3000.00', '2093.00', '577.00', '330.00', '725.00'])
  assert.deepEqual(r.components.at(-1), { kind: 'employerContributions', name: 'workAccidentInsurance', amount: '12.50' })
  const single = { ...pt, household: 'unmarried', dependants: 0, disabledDependants: 0 }
  for (const [gross, expected] of [['920', '0.00'], ['1000', '35.00'], ['1080', '68.00'], ['1120', '81.00']]) {
    assert.equal(result({ ...single, gross }).incomeTax, expected)
  }
  assert.equal(result({ ...single, gross: '2000', dependants: 2 }).incomeTax, '232.00')
  rejects({ ...pt, fgctPaymentDue: true })
  rejects({ ...pt, residence: 'Madeira' })
  rejects({ ...pt, disabledDependants: 3 })
  rejects({ ...pt, accidentInsurancePremium: '0.00' })
})

test('IT with-CUAF hourly INPS and CCNL charges accrue separately for both parties', () => {
  const r = result(it)
  assert.deepEqual([r.gross, r.net, r.incomeTax, r.employeeContributions, r.employerContributions],
    ['2400.00', '2347.20', '0.00', '52.80', '155.20'])
  assert.deepEqual(r.components.map(({ amount }) => amount), ['0.00', '49.60', '3.20', '148.80', '6.40'])
  rejects({ ...it, minimumWeeklyHours: 24 })
  rejects({ ...it, paidHours: 150 })
  rejects({ ...it, sector: 'commercial' })
})

test('GR KPK 101 applies the 2026 family bands and includes the ELPK levy once in August', () => {
  const r = result(gr)
  assert.deepEqual([r.gross, r.net, r.incomeTax, r.employeeContributions, r.employerContributions],
    ['1500.00', '1299.45', '0.00', '200.55', '326.85'])
  const august = result({ ...gr, payDate: '2026-08-31', expectedAnnualTaxablePay: '20000' })
  assert.equal(august.employerContributions, '346.85')
  assert.equal(august.components.at(-1)?.name, 'elpkChildrensCampLevy')
  rejects({ ...gr, expectedAnnualTaxablePay: '20000.01' })
  rejects({ ...gr, expectedAnnualTaxablePay: '11000' })
  rejects({ ...gr, dependentChildren: 3 })
  rejects({ ...gr, insurancePackage: 'KPK-102' })
})

test('runtime schemas and policy dispatch fail closed for missing evidence and out-of-period pay', () => {
  for (const input of [es, pt, it, gr]) {
    const schema = euSouthPayrollInputSchemas[input.country as keyof typeof euSouthPayrollInputSchemas]
    assert.ok(schema.safeParse(input).success)
    for (const key of Object.keys(input)) rejects(Object.fromEntries(Object.entries(input).filter(([k]) => k !== key)))
    for (const payDate of ['2026-06-30\n', '2026-02-29', '2025-12-31', '2027-01-01']) rejects({ ...input, payDate })
    for (const gross of ['1e3', '1,000', '2000.001', '-1', '12\n', 3000]) rejects({ ...input, gross })
    rejects({ ...input, currency: 'USD' })
    rejects({ ...input, payKind: 'christmas' })
    rejects({ ...input, contributionRelief: true })
  }
  rejects(null)
  rejects({ country: '__proto__' })
})
