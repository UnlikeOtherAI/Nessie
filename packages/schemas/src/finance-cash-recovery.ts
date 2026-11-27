import { z } from 'zod'

export const FINANCE_CASH_RECOVERY_RESOURCE = 'finance_cash_recovery' as const
const id = z.string().uuid()
export const FinanceCashRecoveryKeySchema = id.transform(value => value.toLowerCase())
export const FinanceCashRecoveryTargetSchema = z.union([
  z.object({ kind: z.enum(['account', 'entry', 'receipt', 'supplier', 'statement', 'bankLine', 'schedule',
    'template', 'label', 'rate', 'settings', 'report']), id }).strict(),
  z.object({ kind: z.literal('bill'), id, supplierId: id }).strict(),
])
export const FinanceCashRecoveryReferenceSchema = z.object({
  action: z.string().regex(/^[a-z][a-zA-Z.]{0,79}$/),
  target: FinanceCashRecoveryTargetSchema,
}).strict()
export type FinanceCashRecoveryReference = z.infer<typeof FinanceCashRecoveryReferenceSchema>

const scope = z.object({ organizationId: id, teamId: id })
export const FinanceCashRecoveryCapabilitySchema = scope.extend({ available: z.boolean() }).strict()
export const FinanceCashRecoveryResultSchema = scope.extend({
  key: id, committedAt: z.string().datetime(), effect: FinanceCashRecoveryReferenceSchema,
}).strict()
