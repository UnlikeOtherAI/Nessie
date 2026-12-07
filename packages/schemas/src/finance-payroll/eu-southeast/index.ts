import { z } from 'zod'
import { unsupported } from './amounts.js'
import { bulgaria } from './bulgaria.js'
import { cyprus } from './cyprus.js'
import { euSoutheastPayrollSchemas } from './inputs.js'
import { malta } from './malta.js'

export { euSoutheastPayrollSchemas } from './inputs.js'

const payroll = z.discriminatedUnion('country', [
  euSoutheastPayrollSchemas.BG, euSoutheastPayrollSchemas.CY, euSoutheastPayrollSchemas.MT,
])

export function calculateEuSoutheastPayroll(input: unknown) {
  const parsed = payroll.safeParse(input)
  if (!parsed.success) {
    return unsupported(parsed.error.issues.map(issue => (issue.path.join('.') || 'input') + ': ' + issue.message)
      .join('; '))
  }
  const facts = parsed.data
  if (facts.payPeriod !== facts.payDate.slice(0, 7)) {
    return unsupported('Payment and full earnings period must be in the same calendar month of 2026.')
  }
  if (!/[1-9]/.test(facts.gross)) return unsupported('A positive gross cash salary is required.')
  switch (facts.country) {
    case 'BG': return bulgaria(facts)
    case 'CY': return cyprus(facts)
    case 'MT': return malta(facts)
  }
}
