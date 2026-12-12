import { z } from 'zod'
import { APPROVAL_ACTIONS } from './approval-records.js'
import { ClientCalendarDateSchema as date } from './clients-opening-hours.js'
import { FinanceCurrencySchema, FinanceNonnegativeAmountSchema } from './finance-money.js'

const id = z.string().uuid()
const memo = z.string().trim().min(1).max(240)
const amount = FinanceNonnegativeAmountSchema.refine(value => /[1-9]/.test(value))
export const GeneralLedgerAccountKindSchema = z.enum(['asset', 'liability', 'equity', 'income', 'expense'])
export const GeneralLedgerJournalKindSchema = z.enum(['opening', 'manual', 'accrual', 'adjustment'])
export const GeneralLedgerLineSchema = z.object({
  accountId: id, side: z.enum(['debit', 'credit']), amount,
}).strict()
export const GeneralLedgerSourceKindSchema = z.enum([
  'cash_entry', 'native_document', 'native_settlement', 'native_refund', 'payable_bill', 'payable_adjustment',
])
export const GeneralLedgerSourceRefSchema = z.object({ kind: GeneralLedgerSourceKindSchema, id }).strict()
export const GeneralLedgerPostingSourceSchema = z.object({
  primary: GeneralLedgerSourceRefSchema,
  aliases: z.array(GeneralLedgerSourceRefSchema).length(1).optional(),
  distinctReason: memo.optional(),
  rateId: id.optional(),
  priorPeriod: z.object({ sourceDate: date, reason: memo }).strict().optional(),
}).strict()
const coverageHash = z.string().regex(/^[a-f0-9]{64}$/)
export const GeneralLedgerCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('setup'), currency: FinanceCurrencySchema, opensOn: date }).strict(),
  z.object({ action: z.literal('account'), code: z.string().trim().regex(/^[A-Z0-9][A-Z0-9.-]{0,23}$/),
    name: memo, kind: GeneralLedgerAccountKindSchema }).strict(),
  z.object({ action: z.literal('post'), kind: GeneralLedgerJournalKindSchema, date, memo,
    lines: z.array(GeneralLedgerLineSchema).min(2).max(100), source: GeneralLedgerPostingSourceSchema.optional(),
  }).strict(),
  z.object({ action: z.literal('reverse'), journalId: id, date, memo }).strict(),
  z.object({ action: z.literal('close'), date, memo, expectedThroughSequence: z.string().regex(/^[1-9][0-9]{0,17}$/),
    expectedSourceCoverage: coverageHash }).strict(),
])
export const GeneralLedgerRequestSchema = z.object({ key: id, command: GeneralLedgerCommandSchema }).strict()
export const GeneralLedgerSequenceSchema = z.string().regex(/^[1-9][0-9]{0,17}$/)
export const GeneralLedgerReportQuerySchema = z.object({ from: date, until: date,
  throughSequence: GeneralLedgerSequenceSchema.optional(),
}).strict().refine(period => period.from <= period.until)
export const GeneralLedgerReceiptSchema = z.object({
  key: id, id, sequence: GeneralLedgerSequenceSchema,
}).strict()

// Aggregates can exceed one posting line's monetary limit.
const total = z.string().regex(/^-?[0-9]+(?:\.[0-9]{1,3})?$/)
const scope = { organizationId: z.string().min(1), teamId: z.string().min(1) }
export const GeneralLedgerAccountSchema = z.object({ id, code: z.string(), name: z.string(),
  kind: GeneralLedgerAccountKindSchema }).strict()
export const GeneralLedgerWorkspaceSchema = z.object({
  ...scope, today: date, canWrite: z.boolean(), canClose: z.boolean(),
  book: z.object({ id, currency: FinanceCurrencySchema, opensOn: date, closedThrough: date.nullable(),
    throughSequence: GeneralLedgerSequenceSchema }).strict().nullable(),
  accounts: z.array(GeneralLedgerAccountSchema),
}).strict()
export const GeneralLedgerCloseQuerySchema = z.object({ until: date }).strict()
export const GeneralLedgerCloseCoverageSchema = z.object({ from: date, until: date,
  pending: z.number().int().nonnegative(), hash: coverageHash,
}).strict()
export const GeneralLedgerCloseReviewSchema = GeneralLedgerCloseCoverageSchema.extend(scope).strict()
export const GeneralLedgerProposalActions = {
  setup: APPROVAL_ACTIONS.financeGeneralLedgerSetup,
  account: APPROVAL_ACTIONS.financeGeneralLedgerAccount,
  post: APPROVAL_ACTIONS.financeGeneralLedgerPost,
  reverse: APPROVAL_ACTIONS.financeGeneralLedgerReverse,
  close: APPROVAL_ACTIONS.financeGeneralLedgerClose,
} as const
export const GeneralLedgerProposalReviewSchema = z.object({
  command: GeneralLedgerCommandSchema,
  book: GeneralLedgerWorkspaceSchema.shape.book,
  lines: z.array(GeneralLedgerLineSchema.extend({ account: GeneralLedgerAccountSchema }).strict()),
  sourceSnapshotHash: coverageHash.nullable(), closeCoverage: GeneralLedgerCloseCoverageSchema.nullable(),
}).strict()
export const GeneralLedgerProposalSchema = z.object({
  ...scope, id, key: id, approverId: z.string(), intentHash: z.string().regex(/^[a-f0-9]{64}$/),
  operation: z.nativeEnum(GeneralLedgerProposalActions), expiresAt: z.string().datetime(),
  status: z.enum(['pending', 'completed', 'declined', 'cancelled', 'expired']),
  review: GeneralLedgerProposalReviewSchema, receipt: GeneralLedgerReceiptSchema.nullable(),
}).strict().refine(row => row.operation === GeneralLedgerProposalActions[row.review.command.action]
  && (row.status === 'completed' ? row.receipt?.key === row.id : row.receipt === null))
export type GeneralLedgerProposal = z.infer<typeof GeneralLedgerProposalSchema>

export const GENERAL_LEDGER_PATH = '/finance/live/general-ledger'
export function generalLedgerProposalRecordPath({ review, receipt }: GeneralLedgerProposal) {
  if (!receipt) return null
  switch (review.command.action) {
    case 'setup': return GENERAL_LEDGER_PATH
    case 'account': case 'close': return `${GENERAL_LEDGER_PATH}/history?throughSequence=${receipt.sequence}`
    case 'post': case 'reverse': return `${GENERAL_LEDGER_PATH}/journals/${receipt.id}?throughSequence=${receipt.sequence}`
  }
}
const auditOperation = z.object({
  id, sequence: GeneralLedgerSequenceSchema, actorId: z.string(), recordedAt: z.string().datetime(),
  action: z.enum(['setup', 'account', 'post', 'reverse', 'close']),
  journalKind: GeneralLedgerJournalKindSchema.or(z.literal('reversal')).nullable(),
  date: date.nullable(), memo: z.string().nullable(), reversesId: id.nullable(),
  closeCoverage: GeneralLedgerCloseCoverageSchema.nullable(),
})
export const GeneralLedgerHistoryQuerySchema = z.object({
  accountId: id.optional(), from: date.optional(), until: date.optional(),
  before: GeneralLedgerSequenceSchema.optional(),
  throughSequence: GeneralLedgerSequenceSchema.optional(),
}).strict().refine(period => !period.from || !period.until || period.from <= period.until)
export const GeneralLedgerHistorySchema = z.object({
  ...scope, rows: z.array(auditOperation.extend({ account: GeneralLedgerAccountSchema.nullable() }).strict()),
  throughSequence: GeneralLedgerSequenceSchema, next: GeneralLedgerSequenceSchema.nullable(),
}).strict()
export const GeneralLedgerJournalSchema = z.object({
  ...scope, currency: FinanceCurrencySchema, journal: auditOperation.extend({
    reversedById: id.nullable(), lines: z.array(GeneralLedgerLineSchema.extend({
      account: GeneralLedgerAccountSchema, position: z.number().int().positive(),
    })),
    sources: z.array(GeneralLedgerSourceRefSchema),
    priorPeriodSource: z.object({ sourceDate: date, reason: memo }).strict().nullable().optional(),
  }).strict(),
}).strict()
export const GeneralLedgerSourcePageQuerySchema = z.object({
  kind: GeneralLedgerSourceKindSchema, after: id.optional(), from: date.optional(), until: date.optional(),
  throughSequence: GeneralLedgerSequenceSchema.optional(),
}).strict().refine(period => !period.from || !period.until || period.from <= period.until)
export const GeneralLedgerSourcePageSchema = z.object({ ...scope, next: id.nullable(), rows: z.array(z.object({
  ref: GeneralLedgerSourceRefSchema, canonical: GeneralLedgerSourceRefSchema, label: z.string(), date,
  currency: FinanceCurrencySchema, amount: total, postingAmount: total.nullable(), journalId: id.nullable(),
  postedBySequence: z.boolean(),
  rate: z.object({ id, value: z.string(), source: z.string() }).strict().nullable(),
}).strict()) }).strict()
export const GeneralLedgerCounterpartsSchema = z.object({ ...scope, rows: z.array(z.object({
  ref: GeneralLedgerSourceRefSchema, label: z.string(), journalId: id.nullable(),
}).strict()), more: z.boolean() }).strict()
export const GeneralLedgerReportSchema = z.object({
  ...scope, bookId: id, currency: FinanceCurrencySchema, coverage: z.literal('posted_journals'), from: date, until: date,
  throughSequence: GeneralLedgerSequenceSchema,
  accounts: z.array(GeneralLedgerAccountSchema.extend({ debit: total, credit: total,
    periodDebit: total, periodCredit: total })),
  trialBalance: z.object({ debit: total, credit: total }).strict(),
  profitAndLoss: z.object({ income: total, expense: total, net: total }).strict(),
  balanceSheet: z.object({ assets: total, liabilities: total, equity: total,
    priorEarnings: total, periodEarnings: total }).strict(),
}).strict()

export type GeneralLedgerCommand = z.infer<typeof GeneralLedgerCommandSchema>
export type GeneralLedgerLine = z.infer<typeof GeneralLedgerLineSchema>
export type GeneralLedgerSourceRef = z.infer<typeof GeneralLedgerSourceRefSchema>
export type GeneralLedgerSourceKind = z.infer<typeof GeneralLedgerSourceKindSchema>
export type GeneralLedgerPostingSource = z.infer<typeof GeneralLedgerPostingSourceSchema>
export type GeneralLedgerReportQuery = z.infer<typeof GeneralLedgerReportQuerySchema>
export type GeneralLedgerReport = z.infer<typeof GeneralLedgerReportSchema>
export type GeneralLedgerReceipt = z.infer<typeof GeneralLedgerReceiptSchema>
export type GeneralLedgerHistoryQuery = z.infer<typeof GeneralLedgerHistoryQuerySchema>
export type GeneralLedgerSourcePageQuery = z.infer<typeof GeneralLedgerSourcePageQuerySchema>
