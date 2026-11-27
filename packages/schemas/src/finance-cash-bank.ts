import { z } from 'zod'
import { APPROVAL_ACTIONS } from './approval-records.js'
import { ClientCalendarDateSchema as calendarDate } from './clients-opening-hours.js'
import { FinanceAmountSchema, FinanceCurrencySchema } from './finance-money.js'
import { FinanceNativeRuleDateSchema as date } from './finance-native-rules.js'

const id = z.string().uuid()
const label = z.string().trim().min(1).max(240)
export const FINANCE_STATEMENT_MAX_BYTES = 512 * 1024
export const FINANCE_STATEMENT_MAX_ROWS = 1000
/** The recorded movements one bank line may combine. */
export const FINANCE_STATEMENT_MATCH_LIMIT = 20
const matchedIds = z.array(id).max(FINANCE_STATEMENT_MATCH_LIMIT)
  .refine(ids => new Set(ids.map(value => value.toLowerCase())).size === ids.length)
export const FinanceCashBankMatchGroupCommandSchema = z.object({
  action: z.literal('matchGroup'), lineId: id, entryIds: matchedIds, expectedEntryIds: matchedIds,
}).strict()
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
const revision = z.number().int().positive()
/** The statement changes that are the person's own: a program proposes one and the person decides it in Finance. */
export const cashStatementCommands = [
  z.object({ action: z.literal('statementImport'), source: FinanceCashStatementInputSchema }).strict(),
  z.object({ action: z.literal('statementClose'), statementId: id, expectedRevision: revision }).strict(),
  z.object({ action: z.literal('statementReopen'), statementId: id,
    expectedRevision: revision, reason: label }).strict(),
  z.object({ action: z.literal('statementCorrect'), statementId: id, expectedRevision: revision,
    endDate: calendarDate, closingAmount: FinanceAmountSchema, reason: label }).strict(),
] as const
export const FinanceCashStatementCommandSchema = z.discriminatedUnion('action', cashStatementCommands)
export type FinanceCashStatementCommand = z.infer<typeof FinanceCashStatementCommandSchema>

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

const sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const reviewAccount = { accountId: id, accountName: label, currency: FinanceCurrencySchema }
/** The recorded balance and difference are those at the end date and balance the decision would leave. */
const reviewStatement = { ...reviewAccount, statementId: id, revision, filename: label.nullable(), endDate: date,
  closingAmount: z.string(), recordedBalance: z.string(), difference: z.string() }
export const FinanceCashStatementProposalReviewSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('statementImport'), ...reviewAccount, filename: label.nullable(), endDate: date,
    closingAmount: z.string(), originalSha256: sha256, rows: FinanceCashStatementReviewSchema.shape.rows }).strict(),
  z.object({ action: z.literal('statementClose'), ...reviewStatement }).strict(),
  z.object({ action: z.literal('statementReopen'), ...reviewStatement, reason: label }).strict(),
  z.object({ action: z.literal('statementCorrect'), ...reviewStatement, reason: label, nextEndDate: date,
    nextClosingAmount: z.string() }).strict(),
])
export type FinanceCashStatementProposalReview = z.infer<typeof FinanceCashStatementProposalReviewSchema>
export const FinanceCashStatementProposalSchema = z.object({ id, key: id, organizationId: id, teamId: id,
  approverId: id, operation: z.literal(APPROVAL_ACTIONS.financeCashStatement),
  status: z.enum(['pending', 'completed', 'declined', 'cancelled', 'expired']),
  expiresAt: z.string().datetime(), review: FinanceCashStatementProposalReviewSchema, intentHash: sha256,
  receipt: z.object({ key: id, resultId: id }).strict().nullable(),
}).strict()
export type FinanceCashStatementProposal = z.infer<typeof FinanceCashStatementProposalSchema>

export const FinanceCashBankMatchProposalReviewSchema = z.object({
  ...reviewAccount, lineId: id, lineDescription: label, lineReference: label,
  lineDate: date, lineAmount: FinanceAmountSchema,
  previousMatchKey: id.nullable(),
  previousEntries: FinanceCashBankMatchEntriesSchema.max(FINANCE_STATEMENT_MATCH_LIMIT),
  entries: FinanceCashBankMatchEntriesSchema.max(FINANCE_STATEMENT_MATCH_LIMIT),
}).strict()
export const FinanceCashBankMatchProposalSchema = FinanceCashStatementProposalSchema.extend({
  operation: z.literal(APPROVAL_ACTIONS.financeCashMatchGroup),
  review: FinanceCashBankMatchProposalReviewSchema,
})
export type FinanceCashBankMatchProposal = z.infer<typeof FinanceCashBankMatchProposalSchema>
