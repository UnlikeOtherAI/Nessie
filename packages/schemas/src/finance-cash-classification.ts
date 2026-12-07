import { z } from 'zod'
import { FinanceAmountSchema, FinanceMoneySchema, FINANCE_CURRENCY_PRECISION, type FinanceCurrency } from './finance-money.js'

const id = z.string().uuid().transform(value => value.toLowerCase())
const name = z.string().trim().min(1).max(100).refine(value => !/[\u0000-\u001f\u007f]/.test(value))
const revision = z.number().int().min(1).max(2147483647)
export const FinanceCashCategoryKindSchema = z.enum(['income', 'expense', 'transferFee'])
export type FinanceCashCategoryKind = z.infer<typeof FinanceCashCategoryKindSchema>
export const FINANCE_CASH_LABEL_LIMIT = 250
export const FINANCE_CASH_SPLIT_LIMIT = 20
export const FINANCE_CASH_TAG_LIMIT = 30
const group = z.enum(['category', 'tag'])
const labelFields = { id, name, revision, archived: z.boolean() }
const category = z.object({ ...labelFields, group: z.literal('category'), kind: FinanceCashCategoryKindSchema }).strict()
const tag = z.object({ ...labelFields, group: z.literal('tag') }).strict()
export const FinanceCashLabelSchema = z.discriminatedUnion('group', [category, tag])
export type FinanceCashLabel = z.infer<typeof FinanceCashLabelSchema>
export const FinanceCashLabelCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), group, name, kind: FinanceCashCategoryKindSchema.optional() }).strict(),
  z.object({ action: z.literal('rename'), id, expectedRevision: revision, name }).strict(),
  z.object({ action: z.literal('archive'), id, expectedRevision: revision }).strict(),
  z.object({ action: z.literal('restore'), id, expectedRevision: revision }).strict(),
]).refine(command => command.action !== 'create' || (command.group === 'category') === Boolean(command.kind))
export type FinanceCashLabelCommand = z.infer<typeof FinanceCashLabelCommandSchema>
export const FinanceCashLabelRequestSchema = z.object({ key: id, command: FinanceCashLabelCommandSchema }).strict()

const scope = { organizationId: id, teamId: id, write: z.boolean() }
const labels = z.array(FinanceCashLabelSchema).max(2 * FINANCE_CASH_LABEL_LIMIT)
export const FinanceCashLabelsSchema = z.object({ ...scope, labels }).strict()
export type FinanceCashLabels = z.infer<typeof FinanceCashLabelsSchema>

const split = z.object({ categoryId: id, amount: FinanceAmountSchema }).strict()
export const FinanceCashClassificationCommandSchema = z.object({
  expectedRevision: revision.or(z.literal(0)),
  splits: z.array(split).max(FINANCE_CASH_SPLIT_LIMIT),
  tagIds: z.array(id).max(FINANCE_CASH_TAG_LIMIT),
}).strict().refine(({ splits, tagIds }) => new Set(splits.map(part => part.categoryId)).size === splits.length
  && new Set(tagIds).size === tagIds.length)
export type FinanceCashClassificationCommand = z.infer<typeof FinanceCashClassificationCommandSchema>
export const FinanceCashClassificationRequestSchema = z.object({
  key: id, command: FinanceCashClassificationCommandSchema,
}).strict()
const tagSnapshot = z.object({ id, name }).strict()
const splitSnapshot = split.extend({ name, kind: FinanceCashCategoryKindSchema })
export const FinanceCashClassificationSnapshotSchema = z.object({
  splits: z.array(splitSnapshot).max(FINANCE_CASH_SPLIT_LIMIT),
  tags: z.array(tagSnapshot).max(FINANCE_CASH_TAG_LIMIT),
}).strict()
const savedRevision = FinanceCashClassificationSnapshotSchema.extend({
  revision, savedAt: z.string().datetime(), actorId: id.nullable().optional(), actorName: z.string().optional(),
})
export const FINANCE_CASH_CLASSIFICATION_HISTORY_SIZE = 10
export const FinanceCashClassificationQuerySchema = z.object({
  before: z.string().regex(/^[1-9][0-9]{0,9}$/).transform(Number).pipe(revision).optional(),
  attribution: z.enum(['true', 'names']).optional(),
}).strict()
export const FinanceCashClassificationParamsSchema = z.object({ id }).strict()
export const FinanceCashClassificationSchema = z.object({
  ...scope, entryId: id, money: FinanceMoneySchema, transfer: z.boolean(), labels,
  current: savedRevision.nullable(),
  history: z.array(savedRevision).max(FINANCE_CASH_CLASSIFICATION_HISTORY_SIZE),
  nextBefore: revision.nullable(),
}).strict()
export type FinanceCashClassification = z.infer<typeof FinanceCashClassificationSchema>

function minorUnits(currency: FinanceCurrency, amount: string): bigint | null {
  if (!FinanceMoneySchema.safeParse({ currency, amount }).success) return null
  const negative = amount.startsWith('-')
  const [whole = '', fraction = ''] = (negative ? amount.slice(1) : amount).split('.')
  const magnitude = BigInt(whole + fraction.padEnd(FINANCE_CURRENCY_PRECISION[currency], '0'))
  return negative ? -magnitude : magnitude
}

/** A categorized movement has a complete, same-sign split. An empty split is uncategorized. */
export function financeCashSplitConserves(currency: FinanceCurrency, amount: string,
  splits: readonly string[]): boolean {
  if (splits.length === 0) return true
  const total = minorUnits(currency, amount)
  if (total === null || total === 0n) return false
  let allocated = 0n
  for (const part of splits) {
    const units = minorUnits(currency, part)
    if (units === null || units === 0n || (units > 0n) !== (total > 0n)) return false
    allocated += units
  }
  return allocated === total
}
