import { z } from 'zod'
import { DenmarkPayrollSchema, denmark } from './denmark.js'
import { FinlandPayrollSchema, finland } from './finland.js'
import { IrelandPayrollSchema, ireland } from './ireland.js'
import { SwedenPayrollSchema, sweden } from './sweden.js'
import { unsupported } from './money.js'

export const euNorthPayrollSchemas = {
  DK: DenmarkPayrollSchema, SE: SwedenPayrollSchema, FI: FinlandPayrollSchema, IE: IrelandPayrollSchema,
} as const
const payroll = z.discriminatedUnion('country', [
  DenmarkPayrollSchema, SwedenPayrollSchema, FinlandPayrollSchema, IrelandPayrollSchema,
])

export function calculateEuNorthPayroll(input: unknown) {
  const parsed = payroll.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return unsupported(issue ? `${issue.path.join('.') || 'input'}: ${issue.message}` : 'Unsupported payroll facts.')
  }
  switch (parsed.data.country) {
    case 'DK': return denmark(parsed.data)
    case 'FI': return finland(parsed.data)
    case 'IE': return ireland(parsed.data)
    case 'SE': return sweden(parsed.data)
  }
}
