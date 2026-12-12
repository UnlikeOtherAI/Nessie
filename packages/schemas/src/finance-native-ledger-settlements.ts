import { z } from 'zod'
import { FinanceClientRefSchema } from './finance-clients.js'
import { FinanceIssuerReferenceSchema } from './finance-issuer.js'
import { FinanceNativeCommandBaseSchema, FinanceNativeIdSchema, FinanceNativeTextSchema,
  FinanceNativePositiveMoneySchema, FinanceNativeNonnegativeMoneySchema, FinanceNativeDateSchema,
  FinanceNativeSequenceSchema, FinanceNativeAuthoritySchema } from './finance-native-ledger.js'

/** Manual recording of an observed receipt/refund. These contracts cannot execute bank payments. */
export const FinanceNativeSettlementEvidenceSchema = z.object({ kind: z.literal('manual'),
  sourceKey: FinanceNativeIdSchema, reference: FinanceNativeTextSchema,
  attachmentId: FinanceNativeIdSchema.nullable() }).strict()
const SettlementRecord = FinanceNativeCommandBaseSchema.extend({
  settlementId: FinanceNativeIdSchema, issuer: FinanceIssuerReferenceSchema, debtor: FinanceClientRefSchema,
  payer: z.object({ reference: FinanceClientRefSchema.nullable(), description: FinanceNativeTextSchema }).strict(),
  money: FinanceNativePositiveMoneySchema, receivedDate: FinanceNativeDateSchema,
  evidence: FinanceNativeSettlementEvidenceSchema,
}).strict()
export const FinanceNativeSettlementRecordSchema = SettlementRecord.superRefine((value, ctx) => {
  for (const reference of [value.debtor, value.payer.reference].filter(item => item !== null))
    if (reference.organizationId !== value.issuer.organizationId || reference.teamId !== value.issuer.teamId)
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Settlement party scope mismatch' })
})
const partition = (value: { money: { amount: string; currency: string };
  disputedAmount: { amount: string; currency: string } | null }, ctx: z.RefinementCtx) => {
  if (!value.disputedAmount) return
  const units = (amount: string) => {
    if (!/^(0|[1-9][0-9]*)(\.[0-9]{1,3})?$/.test(amount)) return 0n
    const [whole = '', fraction = ''] = amount.split('.')
    return BigInt(whole + fraction.padEnd(3, '0'))
  }
  if (value.disputedAmount.currency !== value.money.currency
    || units(value.disputedAmount.amount) > units(value.money.amount))
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Dispute partition exceeds allocation' })
}
export const FinanceNativeAllocationSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('settlement'), settlementId: FinanceNativeIdSchema }).strict(),
  z.object({ kind: z.literal('credit'), creditId: FinanceNativeIdSchema }).strict(),
])
export const FinanceNativeAllocationCreateSchema = FinanceNativeCommandBaseSchema.extend({
  allocationId: FinanceNativeIdSchema, source: FinanceNativeAllocationSourceSchema, invoiceId: FinanceNativeIdSchema,
  money: FinanceNativePositiveMoneySchema, effectiveDate: FinanceNativeDateSchema,
  expectedThroughSequence: FinanceNativeSequenceSchema,
  // Null explicitly preserves unresolved dispute partition; it never means zero disputed.
  disputedAmount: FinanceNativeNonnegativeMoneySchema.nullable(),
}).strict().superRefine(partition)
export const FinanceNativeAllocationReverseSchema = FinanceNativeCommandBaseSchema.extend({
  reversalId: FinanceNativeIdSchema, allocationId: FinanceNativeIdSchema,
  expectedThroughSequence: FinanceNativeSequenceSchema, effectiveDate: FinanceNativeDateSchema,
  reason: FinanceNativeTextSchema,
}).strict()
export const FinanceNativeRefundRecordSchema = FinanceNativeCommandBaseSchema.extend({
  refundId: FinanceNativeIdSchema, source: FinanceNativeAllocationSourceSchema,
  expectedThroughSequence: FinanceNativeSequenceSchema, money: FinanceNativePositiveMoneySchema,
  refundedDate: FinanceNativeDateSchema, evidence: FinanceNativeSettlementEvidenceSchema,
}).strict()
export const FinanceNativeSettlementSchema = z.object({ id: FinanceNativeIdSchema,
  authority: FinanceNativeAuthoritySchema, economicDebtor: FinanceClientRefSchema,
  payer: SettlementRecord.shape.payer, money: FinanceNativePositiveMoneySchema,
  receivedDate: FinanceNativeDateSchema, evidence: FinanceNativeSettlementEvidenceSchema,
  operationId: FinanceNativeIdSchema,
}).strict().readonly()
export const FinanceNativeAllocationSchema = z.object({ id: FinanceNativeIdSchema,
  ledgerId: FinanceNativeIdSchema, source: FinanceNativeAllocationSourceSchema, invoiceId: FinanceNativeIdSchema,
  money: FinanceNativePositiveMoneySchema, disputedAmount: FinanceNativeNonnegativeMoneySchema.nullable(),
  effectiveDate: FinanceNativeDateSchema, operationId: FinanceNativeIdSchema,
}).strict().superRefine(partition).readonly()
export const FinanceNativeAllocationReversalSchema = z.object({ id: FinanceNativeIdSchema,
  allocationId: FinanceNativeIdSchema, reason: FinanceNativeTextSchema,
  effectiveDate: FinanceNativeDateSchema, operationId: FinanceNativeIdSchema,
}).strict().readonly()
export const FinanceNativeRefundSchema = z.object({ id: FinanceNativeIdSchema, ledgerId: FinanceNativeIdSchema,
  source: FinanceNativeAllocationSourceSchema, money: FinanceNativePositiveMoneySchema,
  refundedDate: FinanceNativeDateSchema, evidence: FinanceNativeSettlementEvidenceSchema,
  operationId: FinanceNativeIdSchema,
}).strict().readonly()
export const FinanceNativeSourceCapacitySchema = z.object({ source: FinanceNativeAllocationSourceSchema,
  throughSequence: FinanceNativeSequenceSchema, original: FinanceNativeNonnegativeMoneySchema,
  activeAllocated: FinanceNativeNonnegativeMoneySchema, recordedRefunds: FinanceNativeNonnegativeMoneySchema,
  available: FinanceNativeNonnegativeMoneySchema,
}).strict().superRefine((value, ctx) => {
  const amounts = [value.original, value.activeAllocated, value.recordedRefunds, value.available]
  if (amounts.some(money => !FinanceNativeNonnegativeMoneySchema.safeParse(money).success)) return
  const units = (amount: string) => {
    const [whole = '', fraction = ''] = amount.split('.')
    return BigInt(whole + fraction.padEnd(3, '0'))
  }
  if (amounts.some(money => money.currency !== value.original.currency)
    || units(value.original.amount) !== units(value.activeAllocated.amount) + units(value.recordedRefunds.amount)
      + units(value.available.amount)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid source capacity' })
})
export type FinanceNativeSettlementRecord = z.infer<typeof FinanceNativeSettlementRecordSchema>
export type FinanceNativeAllocationCreate = z.infer<typeof FinanceNativeAllocationCreateSchema>
export type FinanceNativeAllocationReverse = z.infer<typeof FinanceNativeAllocationReverseSchema>
export type FinanceNativeRefundRecord = z.infer<typeof FinanceNativeRefundRecordSchema>
export type FinanceNativeSettlement = z.infer<typeof FinanceNativeSettlementSchema>
export type FinanceNativeAllocation = z.infer<typeof FinanceNativeAllocationSchema>
export type FinanceNativeSourceCapacity = z.infer<typeof FinanceNativeSourceCapacitySchema>

export type FinanceNativeAllocationReversal = z.infer<typeof FinanceNativeAllocationReversalSchema>
export type FinanceNativeRefund = z.infer<typeof FinanceNativeRefundSchema>
export type FinanceNativeAllocationSource = z.infer<typeof FinanceNativeAllocationSourceSchema>
export type FinanceNativeSettlementEvidence = z.infer<typeof FinanceNativeSettlementEvidenceSchema>
