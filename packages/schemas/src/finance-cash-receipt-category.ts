import { z } from 'zod'
import { FinanceMoneySchema } from './finance-money.js'
import { FinanceNativeRuleDateSchema as date } from './finance-native-rules.js'
import { FINANCE_CASH_LABEL_LIMIT } from './finance-cash-classification.js'

const id = z.string().uuid()
const revision = z.number().int().positive().max(2147483647)

export const FinanceCashReceiptCategoryRefSchema = z.object({ id, name: z.string().min(1).max(100) }).strict()
export type FinanceCashReceiptCategoryRef = z.infer<typeof FinanceCashReceiptCategoryRefSchema>

/** A request that has not settled after this long is abandoned; the next one takes it over. */
export const FINANCE_RECEIPT_SUGGESTION_CLAIM_MS = 3 * 60_000
export const FINANCE_RECEIPT_SUGGESTION_REASON_LIMIT = 400

export const FinanceReceiptSuggestionStateSchema = z.enum([
  'running', 'suggested', 'no_match', 'unreadable', 'failed',
])
export type FinanceReceiptSuggestionState = z.infer<typeof FinanceReceiptSuggestionStateSchema>

/** What the model read from the original. It is shown beside the entered facts and never replaces them. */
export const FinanceReceiptReadFactsSchema = z.object({
  supplier: z.string().min(1).max(240).nullable(),
  date: date.nullable(),
  money: FinanceMoneySchema.nullable(),
}).strict()
export type FinanceReceiptReadFacts = z.infer<typeof FinanceReceiptReadFactsSchema>

const suggestion = z.object({
  state: FinanceReceiptSuggestionStateSchema,
  category: FinanceCashReceiptCategoryRefSchema.nullable(),
  reason: z.string().min(1).max(FINANCE_RECEIPT_SUGGESTION_REASON_LIMIT).nullable(),
  read: FinanceReceiptReadFactsSchema.nullable(),
  requestedAt: z.string().datetime(),
  /** False once the file, its description, the categories or the model changed, or the request was abandoned. */
  current: z.boolean(),
}).strict()
export type FinanceReceiptSuggestion = z.infer<typeof suggestion>

/** Why no suggestion can be requested for an otherwise editable receipt. */
export const FinanceReceiptSuggestionBlockSchema = z.enum([
  'no_categories', 'no_model', 'model_cannot_read_images', 'manual_xml',
])
export type FinanceReceiptSuggestionBlock = z.infer<typeof FinanceReceiptSuggestionBlockSchema>

export const FinanceCashReceiptCategorySchema = z.object({
  organizationId: id, teamId: id, receiptId: id, revision, write: z.boolean(),
  /** The expense category in force: on the recorded expense once there is one, on the receipt before that. */
  applied: FinanceCashReceiptCategoryRefSchema.extend({ archived: z.boolean() }).nullable(),
  /** The recorded expense a decision here also classifies. */
  entryId: id.nullable(),
  /** The expense is split across categories, so it is edited on the transaction. */
  split: z.boolean(),
  editable: z.boolean(),
  categories: z.array(FinanceCashReceiptCategoryRefSchema).max(FINANCE_CASH_LABEL_LIMIT),
  blocked: FinanceReceiptSuggestionBlockSchema.nullable(),
  suggestion: suggestion.nullable(),
}).strict()
export type FinanceCashReceiptCategory = z.infer<typeof FinanceCashReceiptCategorySchema>

/** `retry` asks again after a failed attempt; a settled answer for the same input is returned as saved. */
export const FinanceCashReceiptSuggestionRequestSchema = z.object({
  retry: z.boolean(), allowImageProcessing: z.literal(true).optional(),
}).strict()
