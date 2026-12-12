import { z } from 'zod'
import { FinanceNativeActionSchema, FinanceNativeIdSchema, FinanceNativeVersionSchema } from './finance-native-ledger.js'

/** A fresh explicit read, never a stored source descriptor or authority receipt. */
export const FinanceNativeAgentReadSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('document'), ledgerId: FinanceNativeIdSchema,
    documentId: FinanceNativeIdSchema, documentKind: z.enum(['invoice', 'credit']) }).strict(),
  z.object({ kind: z.literal('issuer_configuration'), ledgerId: FinanceNativeIdSchema,
    issuerId: FinanceNativeIdSchema, version: FinanceNativeVersionSchema }).strict(),
])
/** Read-only reconciliation of one exact accepted attempt; it never resubmits an effect. */
export const FinanceNativeAgentRecoverSchema = z.object({ ledgerId: FinanceNativeIdSchema,
  key: FinanceNativeIdSchema, action: FinanceNativeActionSchema }).strict()
export type FinanceNativeAgentRead = z.infer<typeof FinanceNativeAgentReadSchema>
export type FinanceNativeAgentRecover = z.infer<typeof FinanceNativeAgentRecoverSchema>
