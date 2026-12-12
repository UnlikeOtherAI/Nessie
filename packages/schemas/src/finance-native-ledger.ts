import { z } from 'zod'
import { FinanceClientRefSchema } from './finance-clients.js'
import { FinanceIssuerConfigurationSchema, FinanceIssuerReferenceSchema,
  FinanceEconomicAuthoritySchema, FinancePolicyReferenceSchema } from './finance-issuer.js'
import { FinanceMoneySchema } from './finance-money.js'

const sequenceValue = (value: string): bigint => /^[1-9][0-9]{0,18}$(?![\s\S])/.test(value) ? BigInt(value) : 0n

export const FINANCE_NATIVE_LEDGER_CONTRACT_VERSION = 1 as const
export const FinanceNativeIdSchema = z.string().uuid()
/** PostgreSQL UUID identity is case-insensitive; command commitments still retain exact text. */
export const sameFinanceNativeId = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase()
export const FinanceNativeHashSchema = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/)
export const FinanceNativeSequenceSchema = z.string().regex(/^[1-9][0-9]{0,18}$(?![\s\S])/)
  .refine(value => sequenceValue(value) <= 9223372036854775807n, 'Sequence exceeds PostgreSQL bigint')
export const FinanceNativeVersionSchema = z.number().int().positive().max(2147483647)
export const FinanceNativeTimeSchema = z.string().datetime()
export const FinanceNativeDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(value + 'T00:00:00.000Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}, 'Invalid calendar date')
export const FinanceNativeTextSchema = z.string().trim().min(1).max(500)
/** Structural attribution supplied by the canonical actor wrapper, never by a mutation request. */
export const FinanceNativeAttributionSchema = z.object({
  humanSubject: z.string().min(1).max(500), agentId: FinanceNativeIdSchema.nullable(),
}).strict().readonly()
export const FinanceNativeAuthoritySchema = FinanceEconomicAuthoritySchema.refine(value =>
  value.ledger.kind === 'native', 'Native documents require a native ledger')
export const FinanceNativePositiveMoneySchema = FinanceMoneySchema.refine(value =>
  !value.amount.startsWith('-') && /[1-9]/.test(value.amount), 'Positive money required')
export const FinanceNativeNonnegativeMoneySchema = FinanceMoneySchema.refine(value =>
  !value.amount.startsWith('-'), 'Nonnegative money required')
export const FinanceNativeActionSchema = z.enum(['issuer.configure', 'series.create', 'invoice.issue',
  'credit.issue', 'settlement.record', 'allocation.create', 'allocation.reverse', 'refund.record', 'association.remap',
  'invoice.prepare',
  'credit.prepare',
  'invoice.availability.record',
  'credit.availability.record',
  'invoice.responsibility.record',
  'credit.responsibility.record',
  'invoice.retention.extend',
  'credit.retention.extend',
  'dispute.record',
  'dispute.resolve'])
export const FinanceNativeCommandBaseSchema = z.object({ contractVersion: z.literal(1),
  key: FinanceNativeIdSchema, ledgerId: FinanceNativeIdSchema }).strict()
export const FinanceNativeReceiptSchema = z.object({ id: FinanceNativeIdSchema,
  ledgerId: FinanceNativeIdSchema, key: FinanceNativeIdSchema, contractVersion: z.literal(1),
  action: FinanceNativeActionSchema, inputHash: FinanceNativeHashSchema, resultId: FinanceNativeIdSchema,
  actor: FinanceNativeAttributionSchema, outcome: z.literal('committed'),
  sequence: FinanceNativeSequenceSchema, knownAt: FinanceNativeTimeSchema, effectiveAt: FinanceNativeTimeSchema,
}).strict().readonly()
export const FinanceNativeMutationResultSchema = z.object({ receipt: FinanceNativeReceiptSchema,
  replayed: z.boolean() }).strict()
export const FinanceNativeReceiptReadbackSchema = z.object({ receipt: FinanceNativeReceiptSchema.nullable() }).strict()
export const FinanceNativeEventSchema = z.object({ ledgerId: FinanceNativeIdSchema,
  sequence: FinanceNativeSequenceSchema, operationId: FinanceNativeIdSchema,
  kind: FinanceNativeActionSchema, entityId: FinanceNativeIdSchema,
  knownAt: FinanceNativeTimeSchema, effectiveAt: FinanceNativeTimeSchema }).strict().readonly()
export const FinanceNativeEventQuerySchema = z.object({ afterSequence: FinanceNativeSequenceSchema.optional(),
  throughSequence: FinanceNativeSequenceSchema.optional(), knownThrough: FinanceNativeTimeSchema.optional(),
  effectiveThrough: FinanceNativeTimeSchema.optional(), limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict().superRefine((value, ctx) => {
  if (value.afterSequence && value.throughSequence
    && sequenceValue(value.afterSequence) > sequenceValue(value.throughSequence))
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Reversed sequence range' })
})
export const FinanceNativeEventPageSchema = z.object({ ledgerId: FinanceNativeIdSchema,
  events: z.array(FinanceNativeEventSchema).max(100),
  throughSequence: z.union([z.literal('0'), FinanceNativeSequenceSchema]),
  nextAfterSequence: FinanceNativeSequenceSchema.nullable(), coverage: z.enum(['page', 'exhausted']),
}).strict().superRefine((value, ctx) => {
  let previous = 0n
  for (const event of value.events) {
    if (event.ledgerId !== value.ledgerId || sequenceValue(event.sequence) <= previous
      || sequenceValue(event.sequence) > sequenceValue(value.throughSequence))
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Events must be ordered inside the pinned watermark' })
    previous = sequenceValue(event.sequence)
  }
})
export const FinanceNativeIssuerConfigureSchema = FinanceNativeCommandBaseSchema.extend({
  expectedConfigurationVersion: z.number().int().min(0).max(2147483646),
  configuration: FinanceIssuerConfigurationSchema,
}).strict().superRefine((value, ctx) => {
  if (value.configuration.reference.configurationVersion !== value.expectedConfigurationVersion + 1)
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Configuration must append the next version' })
})
export const FinanceNativeSeriesCreateSchema = FinanceNativeCommandBaseSchema.extend({
  seriesId: FinanceNativeIdSchema, issuer: FinanceIssuerReferenceSchema, kind: z.enum(['invoice', 'credit']),
  prefix: z.string().regex(/^[A-Z0-9/-]{0,32}$(?![\s\S])/), firstNumber: FinanceNativeSequenceSchema,
  numberingPolicy: FinancePolicyReferenceSchema,
}).strict()
export const FinanceNativeSeriesSchema = z.object({ id: FinanceNativeIdSchema, ledgerId: FinanceNativeIdSchema,
  issuerId: FinanceNativeIdSchema, kind: z.enum(['invoice', 'credit']), prefix: z.string().max(32),
  firstNumber: FinanceNativeSequenceSchema, nextNumber: FinanceNativeSequenceSchema,
  numberingPolicy: FinancePolicyReferenceSchema }).strict().readonly()
export const FinanceNativeAssociationRemapSchema = FinanceNativeCommandBaseSchema.extend({
  documentId: FinanceNativeIdSchema, expectedRevision: FinanceNativeVersionSchema,
  target: FinanceClientRefSchema, reviewHash: FinanceNativeHashSchema, reason: FinanceNativeTextSchema,
}).strict()
export const FinanceNativeAssociationSchema = z.object({ id: FinanceNativeIdSchema,
  documentId: FinanceNativeIdSchema, revision: FinanceNativeVersionSchema,
  client: FinanceClientRefSchema, reason: FinanceNativeTextSchema,
  operationId: FinanceNativeIdSchema }).strict().readonly()
export type FinanceNativeReceipt = z.infer<typeof FinanceNativeReceiptSchema>
export type FinanceNativeEvent = z.infer<typeof FinanceNativeEventSchema>
export type FinanceNativeIssuerConfigure = z.infer<typeof FinanceNativeIssuerConfigureSchema>
export type FinanceNativeSeriesCreate = z.infer<typeof FinanceNativeSeriesCreateSchema>
export type FinanceNativeAssociationRemap = z.infer<typeof FinanceNativeAssociationRemapSchema>
export type FinanceNativeMutationResult = z.infer<typeof FinanceNativeMutationResultSchema>
export type FinanceNativeAttribution = z.infer<typeof FinanceNativeAttributionSchema>

export type FinanceNativeAction = z.infer<typeof FinanceNativeActionSchema>
export type FinanceNativeSeries = z.infer<typeof FinanceNativeSeriesSchema>
export type FinanceNativeAssociation = z.infer<typeof FinanceNativeAssociationSchema>
export type FinanceNativeEventQuery = z.infer<typeof FinanceNativeEventQuerySchema>
export type FinanceNativeEventPage = z.infer<typeof FinanceNativeEventPageSchema>
export type FinanceNativeReceiptReadback = z.infer<typeof FinanceNativeReceiptReadbackSchema>
