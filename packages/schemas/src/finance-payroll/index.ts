import { z } from 'zod'
import { unsupported } from './contract.js'
import { hasPayrollCountry, payrollPolicy } from './live/registry.js'
export { payrollPolicy } from './live/registry.js'
export { computePayrollPayment } from './live/calculation.js'

export { PayrollInputSchema, type PayrollInput } from './contract.js'
export { UK_PAYROLL_2026_27 } from './uk-2026-27.js'
export type { PayrollPolicyPeriod } from './policy-period.js'

const routingFields = z.object({ country: z.string(), payDate: z.string().date() })
/** Select by jurisdiction and tax-effective pay date, then validate the country's complete input. */
export function calculatePayroll(raw: unknown) {
  const routing = routingFields.safeParse(raw)
  if (!routing.success) return unsupported('invalid_input')
  const { country, payDate } = routing.data
  if (!hasPayrollCountry(country)) return unsupported('unsupported_country')
  const policy = payrollPolicy(country, payDate)
  return policy ? policy.calculate(raw) : unsupported('unsupported_pay_date')
}

export type PayrollResult = ReturnType<typeof calculatePayroll>
