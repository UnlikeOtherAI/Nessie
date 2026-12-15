import { z } from 'zod'
import { FinanceCurrencySchema } from './finance-money.js'
import { FinanceNativeAttributionSchema, FinanceNativeCommandBaseSchema, FinanceNativeDateSchema,
  FinanceNativeHashSchema, FinanceNativeIdSchema, FinanceNativeNonnegativeMoneySchema,
  FinanceNativePositiveMoneySchema, FinanceNativeSequenceSchema, FinanceNativeTextSchema } from './finance-native-ledger.js'
import { FinanceScheduleInstantSchema } from './finance-schedule.js'

export const FINANCE_NATIVE_DISPUTE_PROTOCOL = 'native-disputes-v1' as const
export const FINANCE_NATIVE_DISPUTE_LIMITS = Object.freeze({ invoices: 1000, eventsPerInvoice: 512,
  eventsPerPrefix: 5000, componentsPerRecord: 1000, componentChangesPerInvoice: 10000 })
const Sequence = z.union([z.literal('0'), FinanceNativeSequenceSchema])
/** A statement recorded by the admitted human; never proof of external completeness or file access. */
export const FinanceNativeDisputeEvidenceSchema = z.object({ kind: z.literal('human_recorded_statement'),
  reference: FinanceNativeTextSchema }).strict()
export const FinanceNativeDisputeComponentSchema = z.object({ lineId: z.string().min(1).max(100),
  kind: z.enum(['net', 'tax']), componentId: z.string().max(100), money: FinanceNativePositiveMoneySchema,
}).strict().superRefine((value, ctx) => {
  if ((value.kind === 'net') !== (value.componentId === ''))
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Net uses the empty component id; tax requires its original id' })
})
export type FinanceNativeDisputeComponent = z.infer<typeof FinanceNativeDisputeComponentSchema>
const Components = z.array(FinanceNativeDisputeComponentSchema).min(1)
  .max(FINANCE_NATIVE_DISPUTE_LIMITS.componentsPerRecord).superRefine((value, ctx) => {
    const ids = value.map(part => JSON.stringify([part.lineId, part.kind, part.componentId]))
    if (new Set(ids).size !== ids.length || value.some(part => part.money.currency !== value[0]?.money.currency))
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Unique original components in one currency required' })
  })
export const FinanceNativeDisputeRecordCommandSchema = FinanceNativeCommandBaseSchema.extend({
  disputeId: FinanceNativeIdSchema, invoiceId: FinanceNativeIdSchema, invoiceEvidenceHash: FinanceNativeHashSchema,
  expectedThroughSequence: FinanceNativeSequenceSchema, effectiveDate: FinanceNativeDateSchema,
  reason: FinanceNativeTextSchema, evidence: FinanceNativeDisputeEvidenceSchema, components: Components,
}).strict()
export const FinanceNativeDisputeResolveCommandSchema = FinanceNativeCommandBaseSchema.extend({
  resolutionId: FinanceNativeIdSchema, disputeId: FinanceNativeIdSchema, invoiceId: FinanceNativeIdSchema,
  invoiceEvidenceHash: FinanceNativeHashSchema, expectedThroughSequence: FinanceNativeSequenceSchema,
  effectiveDate: FinanceNativeDateSchema, reason: FinanceNativeTextSchema, evidence: FinanceNativeDisputeEvidenceSchema,
}).strict()
export type FinanceNativeDisputeRecordCommand = z.infer<typeof FinanceNativeDisputeRecordCommandSchema>
export type FinanceNativeDisputeResolveCommand = z.infer<typeof FinanceNativeDisputeResolveCommandSchema>
export const FinanceNativeDisputeSchema = z.object({ id: FinanceNativeIdSchema, ledgerId: FinanceNativeIdSchema,
  invoiceId: FinanceNativeIdSchema, invoiceEvidenceHash: FinanceNativeHashSchema, currency: FinanceCurrencySchema,
  effectiveDate: FinanceNativeDateSchema, reason: FinanceNativeTextSchema,
  evidence: FinanceNativeDisputeEvidenceSchema, components: Components, operationId: FinanceNativeIdSchema,
}).strict()
export const FinanceNativeDisputeResolutionSchema = z.object({ id: FinanceNativeIdSchema,
  ledgerId: FinanceNativeIdSchema, disputeId: FinanceNativeIdSchema, invoiceId: FinanceNativeIdSchema,
  invoiceEvidenceHash: FinanceNativeHashSchema, effectiveDate: FinanceNativeDateSchema,
  reason: FinanceNativeTextSchema, evidence: FinanceNativeDisputeEvidenceSchema, operationId: FinanceNativeIdSchema,
}).strict()
const Event = z.object({ ledgerId: FinanceNativeIdSchema, sequence: FinanceNativeSequenceSchema,
  operationId: FinanceNativeIdSchema, entityId: FinanceNativeIdSchema,
  knownAt: FinanceScheduleInstantSchema, effectiveAt: FinanceScheduleInstantSchema }).strict()
export const FinanceNativeDisputeHistoryEntrySchema = z.object({ dispute: FinanceNativeDisputeSchema,
  recorded: z.object({ event: Event.extend({ kind: z.literal('dispute.record') }), actor: FinanceNativeAttributionSchema }).strict(),
  resolution: z.object({ value: FinanceNativeDisputeResolutionSchema,
    event: Event.extend({ kind: z.literal('dispute.resolve') }), actor: FinanceNativeAttributionSchema }).strict().nullable(),
}).strict()
export type FinanceNativeDispute = z.infer<typeof FinanceNativeDisputeSchema>
export type FinanceNativeDisputeResolution = z.infer<typeof FinanceNativeDisputeResolutionSchema>
export type FinanceNativeDisputeHistoryEntry = z.infer<typeof FinanceNativeDisputeHistoryEntrySchema>
export const FinanceNativeDisputeCoverageSchema = z.object({ protocol: z.literal(FINANCE_NATIVE_DISPUTE_PROTOCOL),
  ledgerId: FinanceNativeIdSchema, organizationId: FinanceNativeIdSchema, teamId: FinanceNativeIdSchema,
  state: z.literal('complete'), scope: z.literal('recorded_native_only'), origin: z.literal('native_ledger_genesis'),
  throughSequence: Sequence, knownThrough: FinanceScheduleInstantSchema, effectiveThrough: FinanceScheduleInstantSchema,
  externalDisputes: z.literal('not_assessed'), unrecordedDisputes: z.literal('not_assessed'),
  commitment: FinanceNativeHashSchema,
}).strict()
export type FinanceNativeDisputeCoverage = z.infer<typeof FinanceNativeDisputeCoverageSchema>
export const FinanceNativeDisputeInvoiceStateSchema = z.object({ invoiceId: FinanceNativeIdSchema,
  invoiceEvidenceHash: FinanceNativeHashSchema, disputedGross: FinanceNativeNonnegativeMoneySchema,
  activeDisputeIds: z.array(FinanceNativeIdSchema).max(FINANCE_NATIVE_DISPUTE_LIMITS.eventsPerInvoice),
}).strict()
export const FinanceNativeDisputePrefixSchema = z.object({ coverage: FinanceNativeDisputeCoverageSchema,
  invoiceIds: z.array(FinanceNativeIdSchema).max(FINANCE_NATIVE_DISPUTE_LIMITS.invoices),
  history: z.array(FinanceNativeDisputeHistoryEntrySchema).max(FINANCE_NATIVE_DISPUTE_LIMITS.eventsPerPrefix),
  invoices: z.array(FinanceNativeDisputeInvoiceStateSchema).max(FINANCE_NATIVE_DISPUTE_LIMITS.invoices),
}).strict().superRefine((value, ctx) => {
  if (!Sequence.safeParse(value.coverage.throughSequence).success) return
  const ids = new Set(value.invoiceIds), states = value.invoices.map(invoice => invoice.invoiceId)
  const invalid = () => ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Inconsistent native dispute prefix' })
  if (ids.size !== value.invoiceIds.length || states.length !== ids.size || new Set(states).size !== states.length
    || states.some(id => !ids.has(id)) || value.coverage.throughSequence === '0' && ids.size) invalid()
  let events = 0
  for (const item of value.history) {
    if (!ids.has(item.dispute.invoiceId) || item.dispute.ledgerId !== value.coverage.ledgerId) invalid()
    for (const occurrence of [item.recorded, ...(item.resolution ? [item.resolution] : [])]) {
      events++
      if (!FinanceNativeSequenceSchema.safeParse(occurrence.event.sequence).success) continue
      if (occurrence.event.ledgerId !== value.coverage.ledgerId
        || BigInt(occurrence.event.sequence) > BigInt(value.coverage.throughSequence)
        || occurrence.event.knownAt > value.coverage.knownThrough
        || occurrence.event.effectiveAt > value.coverage.effectiveThrough) invalid()
    }
  }
  if (events > FINANCE_NATIVE_DISPUTE_LIMITS.eventsPerPrefix) invalid()
})
export type FinanceNativeDisputePrefix = z.infer<typeof FinanceNativeDisputePrefixSchema>
