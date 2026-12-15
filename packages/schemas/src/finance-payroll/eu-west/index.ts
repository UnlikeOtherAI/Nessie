import { z } from 'zod'
import { belgium, belgiumSchema } from './belgium.js'
import { france, franceSchema } from './france.js'
import { luxembourg, luxembourgSchema } from './luxembourg.js'
import { netherlands, netherlandsSchema } from './netherlands.js'
import { unsupported } from './shared.js'

export const euWestPayrollSchemas = {
  BE: belgiumSchema, FR: franceSchema, LU: luxembourgSchema, NL: netherlandsSchema,
} as const
const inputSchema = z.discriminatedUnion('country', [belgiumSchema, franceSchema, luxembourgSchema, netherlandsSchema])
export type EuWestPayrollInput = z.infer<typeof inputSchema>

export function calculateEuWestPayroll(input: unknown) {
  const result = inputSchema.safeParse(input)
  if (!result.success) {
    return unsupported(result.error.issues.map(issue => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('; '))
  }
  switch (result.data.country) {
    case 'BE': return belgium(result.data)
    case 'FR': return france(result.data)
    case 'LU': return luxembourg(result.data)
    case 'NL': return netherlands(result.data)
  }
}
