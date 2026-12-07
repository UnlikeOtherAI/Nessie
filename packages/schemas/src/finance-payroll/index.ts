import { z } from 'zod'
import { unsupported } from './contract.js'
import { UK_PAYROLL_2026_27 } from './uk-2026-27.js'
import { calculateUK2026 } from './uk-payroll.js'
import type { PayrollPolicyPeriod } from './policy-period.js'

export { PayrollInputSchema, type PayrollInput } from './contract.js'
export { UK_PAYROLL_2026_27 } from './uk-2026-27.js'
export type { PayrollPolicyPeriod } from './policy-period.js'

const routingFields = z.object({ country: z.string(), payDate: z.string().date() })
const policies = [
  { period: UK_PAYROLL_2026_27, calculate: calculateUK2026 },
] satisfies { period: PayrollPolicyPeriod; calculate(input: unknown): unknown }[]

/** Select by jurisdiction and tax-effective pay date, then validate the country's complete input. */
export function calculatePayroll(raw: unknown) {
  const routing = routingFields.safeParse(raw)
  if (!routing.success) return unsupported('invalid_input')
  const { country, payDate } = routing.data
  const candidates = policies.filter(({ period }) => country === period.country)
  if (!candidates.length) return unsupported('unsupported_country')
  const effective = candidates.filter(({ period }) =>
    payDate >= period.effectiveFrom && payDate <= period.effectiveThrough)
  const [policy] = effective
  if (effective.length !== 1 || !policy) return unsupported('unsupported_pay_date')
  return policy.calculate(raw)
}

export type PayrollResult = ReturnType<typeof calculatePayroll>
