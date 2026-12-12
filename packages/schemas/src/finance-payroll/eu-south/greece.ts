import { z } from 'zod'
import { calculated, cents, euros, exactRate, ordinaryMonth, unsupported } from './common.js'

export const GreecePayrollInput = z.object({
  ...ordinaryMonth, country: z.literal('GR'), residence: z.literal('GR'), workCountry: z.literal('GR'),
  sector: z.literal('private-office'), contract: z.literal('permanent-full-time'),
  insurancePackage: z.literal('KPK-101').describe('The employer’s APD lists ordinary mixed IKA-TEAM coverage, package 101.'),
  oeeInsured: z.literal(true).describe('Employee is insured under the Workers’ Welfare Organisation.'),
  salarySchedule: z.literal('14-equivalents-separate').describe('Easter, Christmas and holiday allowances are paid separately.'),
  onlyEmployer: z.literal(true), pensioner: z.literal(false), ageAtYearEnd: z.number().int().min(31).max(64),
  dependentChildren: z.number().int().min(4).max(20).describe('Children recognised as dependants for 2026 wage withholding.'),
  expectedAnnualTaxablePay: euros
    .describe('Projected taxable employment income for 2026 including all holiday and leave payments.'),
  specialTaxRegime: z.literal(false),
}).strict()

export function greecePayroll(input: z.infer<typeof GreecePayrollInput>) {
  const gross = cents(input.gross)
  // Keep clear of statutory minimum-wage subsidies, seniority increases and the e-EFKA ceiling.
  if (gross < 130000n || gross > 776194n) return unsupported('Covered monthly salary starts at EUR 1,300 and ends at the 2026 insurance ceiling.')
  const employee = exactRate(gross, 1337n)
  const employer = exactRate(gross, 2179n)
  if (employee === undefined || employer === undefined) return unsupported('The APD contribution calculation requires sub-cent rounding.')
  const annualised = 14n * (gross - employee)
  const projected = cents(input.expectedAnnualTaxablePay)
  if (projected < annualised || projected > 2000000n || annualised > 2000000n) {
    return unsupported('Both the 14-pay annualisation and the full-year taxable pay projection must fit the EUR 20,000 zero-rate bands.')
  }
  const company: Record<string, bigint> = { efkaKpk101: employer }
  if (input.payDate.slice(5, 7) === '08') company.elpkChildrensCampLevy = 2000n
  return calculated('gr-kpk101-2026-v1', gross, 'wageTaxWithholding', 0n,
    { efkaKpk101: employee }, company)
}
