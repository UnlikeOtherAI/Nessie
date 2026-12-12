export type Country = 'DE' | 'AT' | 'CZ' | 'SK';

type Field =
  | { type: 'literal'; value: string | boolean; description: string }
  | { type: 'boolean' | 'date' | 'month'; description: string }
  | { type: 'money'; minimum: string; maximum: string; wholeUnits: boolean; description: string };

const literal = (value: string | boolean, description: string): Field => ({ type: 'literal', value, description });
const confirm = (description: string) => literal(true, description);
const money = (minimum: string, maximum: string, wholeUnits: boolean, description: string): Field =>
  ({ type: 'money', minimum, maximum, wholeUnits, description });

function monthly(country: Country, minimum: string, maximum: string, wholeUnits = false) {
  return {
    country: literal(country, 'Country of employment, tax residence and social insurance.'),
    currency: literal(country === 'CZ' ? 'CZK' : 'EUR', 'Currency of the wages.'),
    gross: money(minimum, maximum, wholeUnits, 'Gross taxable and insurable cash salary for this month.'),
    payDate: { type: 'date', description: 'Pay date in 2026, YYYY-MM-DD.' } as const,
    payPeriod: { type: 'month', description: 'Full calendar month worked, YYYY-MM, equal to the pay date month.' } as const,
    domesticEmploymentOnly: confirm('Employee lives, works and is insured in this country only, with one employer.'),
    ordinaryEmployment: confirm('Regular private-sector employee, full month on pay, no pension, disability or trainee status.'),
    onlyCashSalary: confirm('One ordinary salary payment only. No bonus, special pay, benefits in kind or reimbursements.'),
    noPayrollAdjustments: confirm('No arrears, absence, corrections, annual settlements, garnishments or other pay deductions.'),
  };
}

const basicAllowance = {
  type: 'boolean', description: 'Did the employee claim the basic monthly allowance by declaration with this employer?',
} as const;

/** Required fields for each closed input object. Literal facts must be confirmed by the caller. */
const profiles = {
  DE: {
    ...monthly('DE', '2500.00', '5500.00'),
    workState: literal('BY', 'Workplace in Bavaria.'),
    taxClass: literal('I', 'ELStAM tax class I for the entire period.'),
    childlessAge24To59: confirm('Aged 24–59 throughout the month and liable for the childless care surcharge.'),
    noChurchTax: confirm('No church tax membership or withholding.'),
    noTaxAdjustments: confirm('No child allowances, ELStAM additions or deductions, pension pay or salary conversion.'),
    healthFund: literal('TK', 'Compulsory statutory TK membership at the general rate, including sickness benefit.'),
    standardSocialInsurance: confirm('Full pension, unemployment and long-term care coverage, outside the transition zone.'),
    employerLevies: literal('TK_STANDARD_U1', 'Employer pays standard TK U1, U2 and insolvency levy. No sector-specific monthly levies.'),
  },
  AT: {
    ...monthly('AT', '1500.00', '6930.00'),
    withholdingMethod: literal('BMF_813B', 'Employer uses the BMF monthly effective tax table on the actual cent-precise wage base (LStR 813b).'),
    workState: literal('Salzburg', 'Employee and taxable business establishment in Salzburg.'),
    ordinarySalariedEmployee: confirm('ASVG salaried employee under 60, subject to AK and housing contributions, no sectoral levies.'),
    noAdditionalRelief: confirm('Standard transport credit only. No family, commuter or other allowances or exemptions.'),
    severanceContributionsDue: confirm('Abfertigung Neu applies for the entire month after the contribution-free first month.'),
    soleEmployeeAtEstablishment: confirm('Only employee in the establishment payroll base this month for DB, DZ and municipal tax rounding.'),
    standardEmployerLevies: confirm('WKO member paying full DB, Salzburg DZ and municipal tax, without reductions or exemptions.'),
  },
  CZ: {
    ...monthly('CZ', '22400.00', '2350416.00', true),
    priorSocialBase: money('0.00', '2350416.00', true, 'Prior 2026 assessment base already counted toward the annual social insurance cap at this employer.'),
    basicAllowanceClaimed: basicAllowance,
    noOtherTaxCredits: confirm('No child bonus or tax relief beyond the declared basic allowance.'),
    standardInsurance: confirm('Ordinary insured employment. No hazardous work, contribution discounts, seasonal or special regimes.'),
    soleEmployeeInRateGroup: confirm('Only employee in the ordinary employer contribution group this month, so aggregate rounding is attributable.'),
  },
  SK: {
    ...monthly('SK', '1000.00', '250000.00'),
    basicAllowanceClaimed: basicAllowance,
    noOtherTaxCredits: confirm('No child tax bonus or other payroll tax credits.'),
    standardInsurance: confirm('Regular monthly income, ordinary social and health insurance, no relief, no municipal police scheme.'),
    employerFunds: confirm('Employer is liable for guarantee insurance and short-time work support financing at the split unemployment rate.'),
  },
} satisfies Record<Country, Record<string, Field>>;

// The form receives the same admission rules that the calculator enforces.
for (const profile of Object.values(profiles)) {
  for (const field of Object.values(profile)) Object.freeze(field);
  Object.freeze(profile);
}
export const euCentralPayrollProfiles = Object.freeze(profiles);

export type PayrollProfile = Readonly<Record<string, Field>>;
