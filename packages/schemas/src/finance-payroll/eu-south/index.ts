import { z } from 'zod'
import { unsupported } from './common.js'
import { GreecePayrollInput, greecePayroll } from './greece.js'
import { ItalyPayrollInput, italyPayroll } from './italy.js'
import { PortugalPayrollInput, portugalPayroll } from './portugal.js'
import { SpainPayrollInput, spainPayroll } from './spain.js'

export const euSouthPayrollInputSchemas = {
  ES: SpainPayrollInput, PT: PortugalPayrollInput, IT: ItalyPayrollInput, GR: GreecePayrollInput,
} as const

const policyInput = z.discriminatedUnion('country', [
  SpainPayrollInput, PortugalPayrollInput, ItalyPayrollInput, GreecePayrollInput,
])

export function calculateEuSouthPayroll(input: unknown) {
  const parsed = policyInput.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return unsupported(issue ? `${issue.path.join('.') || 'input'} — ${issue.message}` : 'Unsupported payroll profile.')
  }
  switch (parsed.data.country) {
    case 'ES': return spainPayroll(parsed.data)
    case 'PT': return portugalPayroll(parsed.data)
    case 'IT': return italyPayroll(parsed.data)
    case 'GR': return greecePayroll(parsed.data)
  }
}
