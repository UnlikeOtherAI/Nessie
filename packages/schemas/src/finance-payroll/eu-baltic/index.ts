import { unsupported } from './amounts.js'
import { BalticPayrollInput } from './input.js'
import { estonia, latvia, lithuania, poland } from './policies.js'

export { euBalticPayrollInputSchemas } from './input.js'

/** Calculates one ordinary resident monthly payslip under the profile documented in SOURCES.md. */
export function calculateEuBalticPayroll(input: unknown) {
  const parsed = BalticPayrollInput.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    const field = issue.path.join('.') || 'record'
    if (issue.code === 'unrecognized_keys') return unsupported('Additional payroll fields require a separate policy.')
    return unsupported(`Unsupported ${field}. ${issue.message}`)
  }
  const pay = parsed.data
  if (pay.payDate.startsWith('2026-01-') && (
    (pay.country === 'LT' && pay.priorGross !== 0n) ||
    (pay.country === 'LV' && pay.priorSocialBase !== 0n) ||
    (pay.country === 'PL' && (pay.priorPensionBase !== 0n || pay.priorTaxableIncome !== 0n))
  )) return unsupported('The first monthly payment in January must have zero 2026 opening balances.')
  switch (pay.country) {
    case 'EE': return estonia(pay)
    case 'LV': return latvia(pay)
    case 'LT': return lithuania(pay)
    case 'PL': return poland(pay)
  }
}
