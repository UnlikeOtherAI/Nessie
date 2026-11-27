import { z } from 'zod'
import { FinanceClientRefSchema, FinanceNativeSettlementEvidenceSchema, FinanceNativeSettlementRecordSchema,
  type FinanceNativeAllocationSource } from '@nessie/schemas'
import type { FinanceNativeSettlementReview } from '@nessie/schemas/finance-native-settlement'
import { SettlementAttemptSchema, type SettlementAttempt } from './attempts'
import type { SettlementContext, SettlementSourceRead } from './contracts'

const Selection = z.object({ reference: FinanceClientRefSchema, label: z.string().min(1).max(500) }).strict()
export const SettlementBufferSchema = z.object({ version: z.literal(1), amount: z.string().max(100),
  currency: z.string().max(3), date: z.string().max(10), payerDescription: z.string().max(500),
  reason: z.string().max(500), disputedAmount: z.string().max(100),
  debtor: Selection.nullable(), payer: Selection.nullable(),
  evidence: z.object({ evidence: FinanceNativeSettlementEvidenceSchema,
    label: z.string().min(1).max(500) }).strict().nullable() }).strict()
export type SettlementBuffer = z.infer<typeof SettlementBufferSchema>
export const emptySettlementBuffer = (): SettlementBuffer => ({ version: 1, amount: '', currency: '', date: '',
  payerDescription: '', reason: '', disputedAmount: '', debtor: null, payer: null, evidence: null })
export type SettlementMode = SettlementAttempt['action']
export const buildSettlementAttempt = (mode: SettlementMode, buffer: SettlementBuffer, context: SettlementContext,
  options: { source?: FinanceNativeAllocationSource; current?: SettlementSourceRead;
    invoiceId?: string; allocationId?: string; reviewed?: FinanceNativeSettlementReview },
  uuid: () => string = () => crypto.randomUUID()): SettlementAttempt => {
  const base = { contractVersion: 1, key: uuid(), ledgerId: context.ledgerId }
  const source = options.source
  const money = { amount: buffer.amount, currency: mode === 'settlement.record' ? buffer.currency
    : options.current?.capacity.available.currency }
  const expectedThroughSequence = options.current?.coverage.point.throughSequence
  const evidence = buffer.evidence?.evidence
  const command = mode === 'settlement.record' ? { ...base, settlementId: uuid(), issuer: context.issuer,
    debtor: buffer.debtor?.reference, payer: { reference: buffer.payer?.reference ?? null,
      description: buffer.payerDescription }, money, receivedDate: buffer.date, evidence, reviewed: options.reviewed }
    : mode === 'allocation.create' ? { ...base, allocationId: uuid(), source, invoiceId: options.invoiceId,
      money, effectiveDate: buffer.date, expectedThroughSequence,
      disputedAmount: buffer.disputedAmount === '' ? null
        : { amount: buffer.disputedAmount, currency: money.currency } }
      : mode === 'allocation.reverse' ? { ...base, reversalId: uuid(), allocationId: options.allocationId,
        expectedThroughSequence, effectiveDate: buffer.date, reason: buffer.reason }
        : { ...base, refundId: uuid(), source, money, refundedDate: buffer.date, expectedThroughSequence, evidence }
  return SettlementAttemptSchema.parse({ action: mode, command })
}

export const buildSettlementRecord = (buffer: SettlementBuffer, context: SettlementContext,
  uuid: () => string = () => crypto.randomUUID()) => FinanceNativeSettlementRecordSchema.parse({
  contractVersion: 1, key: uuid(), ledgerId: context.ledgerId, settlementId: uuid(), issuer: context.issuer,
  debtor: buffer.debtor?.reference, payer: { reference: buffer.payer?.reference ?? null,
    description: buffer.payerDescription }, money: { amount: buffer.amount, currency: buffer.currency },
  receivedDate: buffer.date, evidence: buffer.evidence?.evidence,
})
