import { z } from 'zod'
import { FinanceAmountSchema, FinanceCurrencySchema } from './finance-money.js'
import { FinanceNativeRuleDateSchema as date } from './finance-native-rules.js'

const id = z.string().uuid()
const label = z.string().trim().min(1).max(240)
export const FINANCE_STATEMENT_MAX_BYTES = 512 * 1024
export const FINANCE_STATEMENT_MAX_ROWS = 1000
/** The recorded movements one bank line may combine. */
export const FINANCE_STATEMENT_MATCH_LIMIT = 20
export const FinanceCashStatementLineSchema = z.object({
  externalId: label, date, description: label, amount: FinanceAmountSchema,
}).strict()
export const FinanceCashStatementInputSchema = z.object({
  accountId: id, endDate: date, closingAmount: FinanceAmountSchema,
  filename: label.nullable(),
  original: z.string().min(4).max(4 * Math.ceil(FINANCE_STATEMENT_MAX_BYTES / 3)),
}).strict()
export type FinanceCashStatementInput = z.infer<typeof FinanceCashStatementInputSchema>
export const FinanceCashStatementIssueSchema = z.enum([
  'header', 'syntax', 'rowLimit', 'rowFields', 'rowDate', 'rowAmount',
  'referenceConflict', 'endDate', 'closingAmount', 'samePeriod', 'emptyBalance',
])
export const FinanceCashStatementReviewSchema = z.object({
  organizationId: id, teamId: id, accountId: id, currency: FinanceCurrencySchema,
  existingId: id.nullable(),
  rows: z.array(FinanceCashStatementLineSchema.extend({
    row: z.number().int().positive(), duplicate: z.boolean(),
  }).strict()).max(FINANCE_STATEMENT_MAX_ROWS + 4),
  issues: z.array(z.object({
    code: FinanceCashStatementIssueSchema, row: z.number().int().positive().optional(),
  }).strict()).max(FINANCE_STATEMENT_MAX_ROWS + 2),
}).strict()
export type FinanceCashStatementReview = z.infer<typeof FinanceCashStatementReviewSchema>
export const FinanceCashStatementEventActionSchema = z.enum(['closed', 'reopened', 'corrected'])
export const FinanceCashStatementSchema = z.object({
  id, endDate: date, closingAmount: z.string(), recordedBalance: z.string(),
  difference: z.string(), revision: z.number().int().positive(),
  importedOn: z.string().datetime(), filename: label.nullable(), closed: z.boolean(),
  unmatched: z.number().int().nonnegative(), unmatchedEntries: z.number().int().nonnegative(),
  canClose: z.boolean(), canReopen: z.boolean(),
  history: z.array(z.object({
    sequence: z.number().int().positive(), action: FinanceCashStatementEventActionSchema,
    at: z.string().datetime(), reason: label.nullable(), recordedBalance: z.string(),
    endDate: date, closingAmount: z.string(),
    previousEndDate: date.nullable(), previousClosingAmount: z.string().nullable(),
  }).strict()).optional(),
}).strict()
export type FinanceCashStatement = z.infer<typeof FinanceCashStatementSchema>

const FinanceCashBankMatchEntrySchema = z.object({
  id, description: label, date, amount: FinanceAmountSchema, currency: FinanceCurrencySchema,
}).strict()
export const FinanceCashBankMatchEntriesSchema = z.array(FinanceCashBankMatchEntrySchema)
export const FINANCE_BANK_MATCH_HISTORY_PAGE_SIZE = 25
export const FinanceCashBankMatchHistorySchema = z.object({
  total: z.number().int().nonnegative(),
  rows: z.array(z.object({
    key: id, actorId: id, at: z.string().datetime(),
    previousEntries: FinanceCashBankMatchEntriesSchema, entries: FinanceCashBankMatchEntriesSchema,
  }).strict()).max(FINANCE_BANK_MATCH_HISTORY_PAGE_SIZE),
}).strict()
export type FinanceCashBankMatchHistory = z.infer<typeof FinanceCashBankMatchHistorySchema>
