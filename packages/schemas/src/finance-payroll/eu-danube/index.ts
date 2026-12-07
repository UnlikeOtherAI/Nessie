export type DanubeCountry = 'HU' | 'SI' | 'HR' | 'RO'
export type DanubeField = {
  readonly type: 'choice' | 'amount' | 'date' | 'month'
  readonly description: string
  readonly choices?: readonly string[]
}

function choice(description: string, ...choices: string[]): DanubeField {
  return { type: 'choice', description, choices }
}

function salary(country: DanubeCountry, currency: string) {
  return {
    country: choice('Country of employment, residence and social insurance.', country),
    currency: choice('Currency of the salary.', currency),
    gross: { type: 'amount' as const, description: 'Full contractual monthly base salary before deductions.' },
    payDate: { type: 'date' as const, description: 'Date of the payment in 2026 (YYYY-MM-DD).' },
    earningsMonth: { type: 'month' as const, description: 'Full month worked in 2026 (YYYY-MM).' },
    employment: choice('Resident adult employee, fully insured domestically, working full time for the whole month.',
      'resident-domestic-insured-full-time'),
    payType: choice('Only salary for the earnings month and only wage payment in the payment month. '
      + 'One main job, base salary alone, without bonus, leave pay or benefits.',
      'sole-regular-monthly-base-salary'),
    employerRelief: choice('Employer pays the full contribution rates without hiring incentives or exemptions.', 'none'),
    otherAdjustments: choice('No additional withholding relief, exempt pay, pensioner status, garnishments or corrections.', 'none'),
  }
}

/** Every listed field is required. A choice is a declared payroll fact, never a default. */
export const euDanubePayrollFields = {
  HU: {
    ...salary('HU', 'HUF'),
    wageFloor: choice('Does the position require secondary education or a vocational qualification?',
      'general', 'qualified'),
    personalRelief: choice('No applicable payroll relief, or full eligibility for the under-25 allowance alone. '
      + 'For this case the employee is a Hungarian citizen, earns their only income here, is under 25 '
      + 'or turns 25 in the eligible month and has the full monthly allowance available with no opt-out.', 'none', 'full-under-25-only'),
    employerRegime: choice('Employer pays ordinary szocho, outside KIVA, and owes no rehabilitation levy.',
      'ordinary-szocho-no-rehabilitation-levy'),
  },
  SI: {
    ...salary('SI', 'EUR'),
    contract: choice('Permanent contract with this employer for more than two years.', 'indefinite-after-first-two-years'),
    personalRelief: choice('This main employer applies the full general allowance only. No dependants, disability, '
      + 'senior, rescue service or other payroll allowances.', 'general-only'),
    employerRegime: choice('Private employer paying standard rates. No occupational pension, disability quota '
      + 'charge or special insurance applies.', 'standard-private'),
    ozpPayer: choice('This main employer must withhold the full fixed monthly OZP health contribution.', 'main-employer'),
  },
  HR: {
    ...salary('HR', 'EUR'),
    taxMunicipality: choice('Municipality of residence on the payroll tax card.', 'Zagreb', 'Ivanić-Grad'),
    pensionPillars: choice('Employee pays into both statutory pension pillars at ordinary rates.', 'I-and-II'),
    taxCard: choice('The employer holds the tax card and applies the full basic allowance. No additional '
      + 'personal allowances or special tax reductions apply.', 'full-basic-only'),
    annualAdjustment: choice('This payment requires no annual tax adjustment.', 'none'),
    annualPensionCap: choice('The full contribution base for this payment remains under the annual pension ceiling.',
      'not-reached-this-payment'),
  },
  RO: {
    ...salary('RO', 'RON'),
    personalRelief: choice('Employee is 27 or older, with no dependants, schoolchild allowance, union dues, '
      + 'private pension or other deductions at the main job.', 'age-27-plus-no-dependants-or-other-deductions'),
    workConditions: choice('Ordinary private-sector employment under normal working conditions, general minimum wage, '
      + 'standard tax and insurance, outside sector-specific schemes.', 'normal'),
    camBasis: choice('This salary accounts for the entire employer CAM assessment base this month.', 'only-insured-payroll-base'),
    minimumWageExemption: choice('Full-month statutory minimum wage exemption eligibility, including no '
      + 'disqualifying base-salary reduction, or inapplicable because base salary exceeds minimum.',
      'eligible-full-month', 'inapplicable'),
  },
} satisfies Record<DanubeCountry, Record<string, DanubeField>>

type ComponentKind = 'incomeTax' | 'employeeContribution' | 'employerContribution' | 'allowance'
type UnitsComponent = { code: string, kind: ComponentKind, amount: bigint }
type PayrollInput = Record<string, string | undefined> & { payDate: string, earningsMonth: string, gross: string }
type Unsupported = { status: 'unsupported', reason: string }

function unsupported(reason: string): Unsupported {
  return { status: 'unsupported', reason }
}

// Forints and lei in HU/RO, euro cents in HR/SI. Each statutory line rounds once.
function portion(base: bigint, basisPoints: bigint) {
  return (base * basisPoints + 5_000n) / 10_000n
}

function min(a: bigint, b: bigint) { return a < b ? a : b }
function sum(parts: UnitsComponent[], kind: ComponentKind) {
  return parts.reduce((total, entry) => total + (entry.kind === kind ? entry.amount : 0n), 0n)
}

function component(code: string, kind: ComponentKind, amount: bigint): UnitsComponent {
  return { code, kind, amount }
}

function hungary(input: PayrollInput, gross: bigint) {
  const minimum = input.wageFloor === 'qualified' ? 373_200n : 322_800n
  if (gross < minimum) return unsupported('Gross salary is below the full-time minimum for this position.')
  const allowance = input.personalRelief === 'full-under-25-only' ? min(gross, 715_765n) : 0n
  return [
    component('under25Allowance', 'allowance', allowance),
    component('szja', 'incomeTax', portion(gross - allowance, 1500n)),
    component('tb', 'employeeContribution', portion(gross, 1850n)),
    component('szocho', 'employerContribution', portion(gross, 1300n)),
  ]
}

function slovenianTax(base: bigint) {
  // FURS publishes these monthly base amounts explicitly, including their rounding.
  if (base > 686_219n) return 214_253n + portion(base - 686_219n, 5000n)
  if (base > 476_541n) return 132_478n + portion(base - 476_541n, 3900n)
  if (base > 238_270n) return 53_849n + portion(base - 238_270n, 3300n)
  if (base > 81_012n) return 12_962n + portion(base - 81_012n, 2600n)
  return portion(base, 1600n)
}

function slovenia(input: PayrollInput, gross: bigint) {
  if (gross < 148_188n) return unsupported('Gross salary is below the 2026 full-time minimum wage.')
  if (input.payDate >= '2026-03-01' && gross < 152_162n) {
    return unsupported('This payment requires contributions on the difference up to the minimum insurance base.')
  }
  const parts: UnitsComponent[] = []
  const rates = [
    ['pension', 1550n, 885n], ['health', 636n, 656n], ['parental', 10n, 10n],
    ['unemployment', 14n, 6n], ['longTermCare', 100n, 100n], ['workInjury', 0n, 53n],
  ] as const
  for (const [name, employeeRate, employerRate] of rates) {
    if (employeeRate) parts.push(component(name + 'Employee', 'employeeContribution', portion(gross, employeeRate)))
    parts.push(component(name + 'Employer', 'employerContribution', portion(gross, employerRate)))
  }
  const healthCharge = input.earningsMonth < '2026-03' ? 3717n : 3936n
  parts.push(component('ozp', 'employeeContribution', healthCharge))
  const allowance = 46_266n
  const taxable = gross - sum(parts, 'employeeContribution') - allowance
  parts.push(component('generalAllowance', 'allowance', allowance), component('dohodnina', 'incomeTax', slovenianTax(taxable)))
  return parts
}

function croatia(input: PayrollInput, gross: bigint) {
  if (gross < 105_000n || gross > 1_195_800n) {
    return unsupported('This policy covers salaries from the full-time minimum to the monthly pension ceiling.')
  }
  // JOPPD field 12.9 reports the pillar I reduction separately in cents.
  const pensionReduction = gross < 130_000n ? portion(130_000n - gross, 5000n) : 0n
  const firstPillar = portion(gross - pensionReduction, 1500n)
  const secondPillar = portion(gross, 500n)
  const taxable = gross - firstPillar - secondPillar - 60_000n
  const [lowRate, highRate] = input.taxMunicipality === 'Zagreb' ? [2300n, 3300n] as const : [2100n, 3100n] as const
  const lowBase = min(taxable, 500_000n)
  return [
    component('pillarIBaseReduction', 'allowance', pensionReduction),
    component('pillarI', 'employeeContribution', firstPillar),
    component('pillarII', 'employeeContribution', secondPillar),
    component('basicAllowance', 'allowance', 60_000n),
    component('localIncomeTax', 'incomeTax', portion(lowBase, lowRate) + portion(taxable - lowBase, highRate)),
    component('health', 'employerContribution', portion(gross, 1650n)),
  ]
}

function romania(input: PayrollInput, gross: bigint) {
  const firstHalf = input.earningsMonth <= '2026-06'
  const minimum = firstHalf ? 4050n : 4325n
  if (gross < minimum) return unsupported('Base salary is below the general full-time minimum for the earnings month.')
  if ((input.minimumWageExemption === 'eligible-full-month') !== (gross === minimum)) {
    return unsupported('This minimum-wage declaration and base salary do not establish an admitted exemption case.')
  }
  // Article 77(4), no dependants: 20% at minimum, then 0.5 points less per started 50 lei.
  const band = min((gross - minimum + 49n) / 50n, 40n)
  const deductionNumerator = minimum * (40n - band)
  if (deductionNumerator % 200n !== 0n) {
    return unsupported('This tapered personal deduction requires a fractional-leu deduction rounding rule.')
  }
  const exemption = gross === minimum ? (firstHalf ? 300n : 200n) : 0n
  const basis = gross - exemption
  const pension = portion(basis, 2500n)
  const health = portion(basis, 1000n)
  const allowance = deductionNumerator / 200n
  return [
    component('minimumWageExemption', 'allowance', exemption),
    component('basicDeduction', 'allowance', allowance),
    component('cas', 'employeeContribution', pension),
    component('cass', 'employeeContribution', health),
    component('incomeTax', 'incomeTax', portion(basis - pension - health - allowance, 1000n)),
    component('cam', 'employerContribution', portion(basis, 225n)),
  ]
}

function parseGross(value: string, euros: boolean) {
  if (value.length > 19 || !/^[1-9]\d{0,14}(?:\.\d{1,2})?$(?![\s\S])/.test(value)) return null
  const [whole = '', fraction = ''] = value.split('.')
  if (euros) return BigInt(whole + fraction.padEnd(2, '0'))
  return /[1-9]/.test(fraction) ? null : BigInt(whole)
}

function isCountry(value: unknown): value is DanubeCountry {
  return typeof value === 'string' && Object.hasOwn(euDanubePayrollFields, value)
}

export function calculateEuDanubePayroll(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return unsupported('Expected a payroll input object.')
  const raw = input as Record<string, unknown>
  if (!Object.hasOwn(raw, 'country') || !isCountry(raw.country)) return unsupported('Unsupported payroll country.')
  const country = raw.country
  const fields: Record<string, DanubeField> = euDanubePayrollFields[country]
  if (Object.keys(raw).some(key => !Object.hasOwn(fields, key))) return unsupported('Unexpected field for this payroll policy.')
  for (const [key, field] of Object.entries(fields)) {
    const value = raw[key]
    if (!Object.hasOwn(raw, key) || typeof value !== 'string' || (field.choices && !field.choices.includes(value))) {
      return unsupported('Missing or unsupported ' + key + '. ' + field.description)
    }
  }
  const payroll = raw as PayrollInput
  const { payDate, earningsMonth } = payroll
  if (!payDate || !/^2026-\d\d-\d\d$(?![\s\S])/.test(payDate)) return unsupported('Expected a payment date in 2026.')
  const date = new Date(payDate + 'T00:00:00Z')
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== payDate) return unsupported('Invalid payment date.')
  if (!earningsMonth || !/^2026-(?:0[1-9]|1[0-2])$(?![\s\S])/.test(earningsMonth)) {
    return unsupported('Expected an earnings month in 2026.')
  }
  const monthsApart = date.getUTCMonth() + 1 - Number(earningsMonth.slice(-2))
  if (monthsApart < 0 || monthsApart > 1) return unsupported('Only payment in the earnings month or following month is supported.')
  const euros = country === 'HR' || country === 'SI'
  const gross = parseGross(payroll.gross, euros)
  if (gross === null) return unsupported(euros ? 'Enter a positive euro salary to cent precision.' : 'Enter a positive whole-unit salary.')
  const calculators = { HU: hungary, SI: slovenia, HR: croatia, RO: romania }
  const parts = calculators[country](payroll, gross)
  if (!Array.isArray(parts)) return parts
  const format = (units: bigint) => euros ? String(units / 100n) + '.' + String(units % 100n).padStart(2, '0') : String(units)
  const employee = sum(parts, 'employeeContribution')
  const tax = sum(parts, 'incomeTax')
  return {
    status: 'calculated' as const, policyVersion: country + '-ordinary-monthly-2026-v1',
    gross: format(gross), net: format(gross - employee - tax), incomeTax: format(tax),
    employeeContributions: format(employee), employerContributions: format(sum(parts, 'employerContribution')),
    components: parts.map(part => ({ ...part, amount: format(part.amount) })),
  }
}
