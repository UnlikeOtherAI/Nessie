import { z } from 'zod'
import { FinanceNativeHashSchema, FinanceNativeIdSchema } from './finance-native-ledger.js'

const Original = z.object({ ledgerId: FinanceNativeIdSchema, key: FinanceNativeIdSchema,
  inputHash: FinanceNativeHashSchema }).strict()
/** A current selected-team admin observation, bound to the complete original setup intent. */
export const FinanceNativeSetupReconciliationSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unresolved'), original: Original }).strict(),
  z.object({ status: z.literal('namespace_rejected'), original: Original,
    canonical: z.object({ ledgerId: FinanceNativeIdSchema, issuerId: FinanceNativeIdSchema,
      configurationVersion: z.number().int().positive().max(2147483647) }).strict() }).strict(),
])
export type FinanceNativeSetupReconciliation = z.infer<typeof FinanceNativeSetupReconciliationSchema>
