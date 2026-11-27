import { z } from 'zod'
import { FinanceNativeAllocationCreateSchema, canonicalExecutorJson,
  FinanceNativeAllocationReverseSchema, FinanceNativeRefundRecordSchema, FinanceNativeReceiptSchema,
  FinanceNativeMutationResultSchema, type FinanceNativeReceipt } from '@nessie/schemas'
import { FinanceNativeSettlementCommitSchema } from '@nessie/schemas/finance-native-settlement'
import { FinanceNativeRecoveredOperationSchema } from '@nessie/schemas/finance-native-operations'
import type { FinanceNativeSettlementAdapter } from './contracts'

export const SettlementAttemptSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('settlement.record'), command: FinanceNativeSettlementCommitSchema }).strict(),
  z.object({ action: z.literal('allocation.create'), command: FinanceNativeAllocationCreateSchema }).strict(),
  z.object({ action: z.literal('allocation.reverse'), command: FinanceNativeAllocationReverseSchema }).strict(),
  z.object({ action: z.literal('refund.record'), command: FinanceNativeRefundRecordSchema }).strict(),
])
export type SettlementAttempt = z.infer<typeof SettlementAttemptSchema>
export const SettlementJournalEntrySchema = z.object({ attempt: SettlementAttemptSchema,
  state: z.enum(['pending', 'refused', 'committed']), receipt: FinanceNativeReceiptSchema.nullable() }).strict()
export type SettlementJournalEntry = z.infer<typeof SettlementJournalEntrySchema>
export const SettlementJournalSchema = z.array(SettlementJournalEntrySchema).max(1000)
export type SettlementFailure = 'invalid' | 'conflict' | 'capacity' | 'source' | 'authority' | 'historical'
  | 'unavailable'
/** Only transport-confirmed pre-commit refusals may use this class. Timeouts/disclosure loss stay unknown. */
export class SettlementRefusal extends Error {
  constructor(readonly reason: SettlementFailure) { super(reason); this.name = 'SettlementRefusal' }
}
export const attemptResultId = (attempt: SettlementAttempt): string => {
  switch (attempt.action) {
    case 'settlement.record': return attempt.command.settlementId
    case 'allocation.create': return attempt.command.allocationId
    case 'allocation.reverse': return attempt.command.reversalId
    case 'refund.record': return attempt.command.refundId
  }
}
export const matchSettlementReceipt = (attempt: SettlementAttempt, value: unknown): FinanceNativeReceipt => {
  const receipt = FinanceNativeReceiptSchema.parse(value)
  if (receipt.ledgerId !== attempt.command.ledgerId || receipt.key !== attempt.command.key
    || receipt.action !== attempt.action || receipt.resultId !== attemptResultId(attempt))
    throw new Error('Settlement outcome mismatch')
  return receipt
}
/** Same strict-JSON command-v1 commitment as the landed kernel, using the existing shared canonical encoder. */
export const settlementInputCommitment = async (input: SettlementAttempt): Promise<string> => {
  const attempt = SettlementAttemptSchema.parse(input)
  const bytes = new TextEncoder().encode(canonicalExecutorJson({ commitmentVersion: 'finance-native-command-v1',
    contractVersion: 1, action: attempt.action, command: attempt.command }))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}
export const verifySettlementReceipt = async (attempt: SettlementAttempt, value: unknown) => {
  const receipt = matchSettlementReceipt(attempt, value)
  if (receipt.inputHash !== await settlementInputCommitment(attempt)) throw new Error('Settlement input commitment mismatch')
  return receipt
}
const freezeRequest = <T,>(value: T): T => {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeRequest(child)
    Object.freeze(value)
  }
  return value
}
export const submitSettlementAttempt = async (adapter: FinanceNativeSettlementAdapter,
  input: SettlementAttempt): Promise<FinanceNativeReceipt> => {
  const attempt = freezeRequest(SettlementAttemptSchema.parse(input))
  const value = attempt.action === 'settlement.record' ? await adapter.recordFinanceNativeSettlement(attempt.command)
    : attempt.action === 'allocation.create' ? await adapter.allocateFinanceNativeSource(attempt.command)
      : attempt.action === 'allocation.reverse' ? await adapter.reverseFinanceNativeAllocation(attempt.command)
        : await adapter.recordFinanceNativeRefund(attempt.command)
  return verifySettlementReceipt(attempt, FinanceNativeMutationResultSchema.parse(value).receipt)
}
export const recoverSettlementAttempt = async (adapter: FinanceNativeSettlementAdapter, attempt: SettlementAttempt) => {
  const result = FinanceNativeRecoveredOperationSchema.parse(await adapter.recoverFinanceNativeOperation({
    ledgerId: attempt.command.ledgerId, key: attempt.command.key, action: attempt.action }))
  return result.receipt ? verifySettlementReceipt(attempt, result.receipt) : null
}
export const inspectSettlementJournal = (value: unknown, ledgerId: string): SettlementJournalEntry[] => {
  const entries = SettlementJournalSchema.parse(value)
  if (entries.some(entry => entry.attempt.command.ledgerId !== ledgerId
    || (entry.state === 'committed') !== Boolean(entry.receipt)
    || (entry.receipt && !matchSettlementReceipt(entry.attempt, entry.receipt)))
    || entries.filter(entry => entry.state === 'pending').length > 1
    || new Set(entries.map(entry => entry.attempt.command.key)).size !== entries.length)
    throw new Error('Invalid retained settlement attempts')
  return entries
}
