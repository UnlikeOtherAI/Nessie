import { z } from 'zod'
import { APPROVAL_ACTIONS } from './approval-records.js'
import { FinanceAmountSchema, FinanceCurrencySchema, FinanceMoneySchema } from './finance-money.js'
import { ClientCalendarDateSchema as date } from './clients-opening-hours.js'
import { FinanceCashRecurrenceFields, FinanceCashScheduleDetailsSchema } from './finance-cash-recurrence.js'
import type { PolicyAction } from './governance.js'

export { advanceCashSchedule, cashBusinessDate, cashDate, dayString, FinanceCashSchedulePreviewSchema,
  FINANCE_CASH_MAX_RESUME_SKIPS, nextCashDate, previewCashSchedule } from './finance-cash-recurrence.js'
export type { FinanceCashRecurrence } from './finance-cash-recurrence.js'

import { cashStatementCommands, FINANCE_STATEMENT_MATCH_LIMIT, FinanceCashBankMatchGroupCommandSchema,
  FinanceCashBankMatchHistorySchema, FinanceCashStatementLineSchema, FinanceCashStatementSchema,
} from './finance-cash-bank.js'
export * from './finance-cash-bank.js'
import { cashReceiptCommands, FinanceCashReceiptStatusSchema, FinanceCashVoidReceiptSchema } from './finance-cash-receipts.js'
export { FinanceCashPostScheduledSchema, FinanceCashScheduledPostingReviewSchema, FinanceCashScheduleProposalSchema,
  type FinanceCashPostScheduled, type FinanceCashScheduledPostingReview, type FinanceCashScheduleProposal,
} from './finance-cash-schedule-proposals.js'
export { FINANCE_RECEIPT_MATCH_PAGE_SIZE, FINANCE_RECEIPT_LINE_LIMIT,
  FinanceReceiptPriceBasisSchema, FinanceReceiptTaxTreatmentSchema,
  FinanceCashPostReceiptSchema, FinanceCashReceiptPostingReviewSchema, FinanceCashReceiptProposalSchema,
  FinanceCashVoidReceiptSchema, type FinanceCashReceiptProposal,
  FinanceCashReceiptLineEvidenceSchema, FinanceCashDuplicateReceiptSchema, type FinanceCashReceiptLineInput,
  FinanceCashReceiptMatchPageSchema, type FinanceCashReceiptMatchPage, type FinanceCashReceiptLink,
  FINANCE_RECEIPT_HISTORY_PAGE_SIZE, FINANCE_RECEIPT_MAX_BYTES, FinanceCashReceiptDetailSchema,
  FINANCE_CASH_RECEIPT_DETAIL_HEADER, FINANCE_CASH_RECEIPT_DETAIL_VERSION, FinanceCashReceiptLegacyDetailSchema,
  EMPLOYEE_RECEIPT_HISTORY_HEADER, EmployeeReceiptFactsSchema, EmployeeReceiptRowSchema,
  EmployeeReceiptPageSchema, EmployeeReceiptSubmitSchema,
  type EmployeeReceiptRow, type EmployeeReceiptFacts, financeReceiptFileMatches, isFinanceReceiptXml, FinanceReceiptScanSchema, FinanceReceiptOriginalSchema, FinanceReceiptMimeSchema, type FinanceCashReceiptDetail, type FinanceCashReceiptSnapshot } from './finance-cash-receipts.js'

export const FINANCE_CASH_POLICY_ACTIONS = ['view', 'create', 'edit', 'link', 'revoke'] as const satisfies readonly PolicyAction[]
export const SendMailAttachmentToFinanceInputSchema = z.object({
  folder: z.string().min(1).max(500).optional(),
  messageId: z.string().min(1).max(500),
  attachmentIndex: z.number().int().min(0).max(99),
  note: z.string().max(1000).optional(),
  amount: z.string().trim().min(1).max(40).optional(),
  currency: FinanceCurrencySchema.optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  confirmSharedFinance: z.boolean().optional(),
}).strict()

const id = z.string().uuid()
const label = z.string().trim().min(1).max(240)
const transferFields = {
  receivedAmount: FinanceAmountSchema.optional(), feeAmount: FinanceAmountSchema.nullable().optional(),
}
const transferTarget = { destinationId: id.optional(), ...transferFields }
const templateFields = { name: label, description: label, accountId: id, destinationId: id.optional(),
  supplierId: id.optional(), categoryId: id.optional(), amount: FinanceAmountSchema.optional(),
  kind: z.enum(['income', 'expense', 'transfer']) }
const templateFence = { templateId: id, expectedRevision: z.number().int().positive() }
const account = z.object({ accountId: id })
const occurrence = account.extend({ date, description: label, amount: FinanceAmountSchema })
const optionalId = id.nullable()
const scheduleFence = z.object({ scheduleId: id, expectedDate: date,
  expectedRevision: z.number().int().nonnegative().optional() })
const editFence = scheduleFence.extend({ expectedRevision: z.number().int().nonnegative() })
const accountOpening = z.object({ action: z.literal('account'), name: label, date, opening: FinanceMoneySchema }).strict()
const entry = occurrence.extend({ action: z.literal('entry'), receiptId: optionalId,
  supplierId: optionalId, categoryId: id.optional() }).strict()
const reversal = z.object({ action: z.literal('reverseEntry'), entryId: id, date, description: label }).strict()
const transfer = occurrence.extend({ action: z.literal('transfer'), destinationId: id, ...transferFields }).strict()
export const FinanceCashCommandSchema = z.discriminatedUnion('action', [
  accountOpening,
  account.extend({ action: z.literal('renameAccount'), name: label, expectedName: label }).strict(),
  account.extend({ action: z.literal('archiveAccount') }).strict(),
  account.extend({ action: z.literal('reactivateAccount') }).strict(),
  reversal, entry, transfer,
  z.object({ action: z.literal('createTemplate'), ...templateFields }).strict(),
  z.object({ action: z.literal('editTemplate'), ...templateFields, ...templateFence }).strict(),
  z.object({ action: z.literal('archiveTemplate'), ...templateFence }).strict(),
  z.object({ action: z.literal('supplier'), name: label, reference: z.string().trim().max(240) }).strict(),
  ...cashReceiptCommands,
  account.extend({ action: z.literal('import'), lines: z.array(FinanceCashStatementLineSchema).min(1).max(1000) }).strict(),
  ...cashStatementCommands,
  z.object({ action: z.literal('match'), lineId: id, entryId: optionalId, expectedEntryId: optionalId }).strict(),
  FinanceCashBankMatchGroupCommandSchema,
  occurrence.extend({ action: z.literal('schedule'), ...transferTarget, ...FinanceCashRecurrenceFields }).strict(),
  editFence.extend({ action: z.literal('editSchedule'), date, description: label, amount: FinanceAmountSchema,
    ...transferFields, ...FinanceCashRecurrenceFields }).strict(),
  scheduleFence.extend({ action: z.literal('postScheduled'), correction: z.object({ amount: FinanceAmountSchema,
    description: label, ...transferFields }).strict().optional() }).strict(),
  scheduleFence.extend({ action: z.literal('stopSchedule') }).strict(),
  editFence.extend({ action: z.literal('skipSchedule') }).strict(),
  editFence.extend({ action: z.literal('pauseSchedule') }).strict(),
  editFence.extend({ action: z.literal('resumeSchedule'), missed: z.enum(['review', 'skip']) }).strict(),
  z.object({ action: z.literal('preferences'), currency: FinanceCurrencySchema.nullable() }).strict(),
])
export type FinanceCashCommand = z.infer<typeof FinanceCashCommandSchema>
// Receipt postings name the receipt revision through the existing postReceipt approval.
const effectId = id.transform(value => value.toLowerCase())
export const FinanceCashEffectCommandSchema = z.discriminatedUnion('action', [
  accountOpening,
  entry.extend({ accountId: effectId, receiptId: z.null(), supplierId: effectId.nullable(),
    categoryId: effectId.optional() }),
  transfer.extend({ accountId: effectId, destinationId: effectId }),
  reversal.extend({ entryId: effectId }), FinanceCashVoidReceiptSchema.extend({ receiptId: effectId }),
])
export type FinanceCashEffectCommand = z.infer<typeof FinanceCashEffectCommandSchema>
export const FinanceCashEffectOperations = {
  account: APPROVAL_ACTIONS.financeCashOpenAccount,
  entry: APPROVAL_ACTIONS.financeCashPostEntry,
  transfer: APPROVAL_ACTIONS.financeCashTransfer,
  reverseEntry: APPROVAL_ACTIONS.financeCashReverseEntry,
  voidReceipt: APPROVAL_ACTIONS.financeCashVoidReceipt,
} as const
const cashDigest = z.string().regex(/^[0-9a-f]{64}$/)
const effectMovement = z.object({ accountId: id, accountName: z.string(), date, money: FinanceMoneySchema,
  role: z.enum(['entry', 'transferOut', 'transferIn', 'fee', 'reversal']), sourceId: id.nullable() }).strict()
const effectOpening = z.object({ name: label, date, money: FinanceMoneySchema }).strict()
export const FinanceCashEffectReviewSchema = z.object({ command: FinanceCashEffectCommandSchema,
  movements: z.array(effectMovement).max(3), opening: effectOpening.nullable(),
  sourceFactsHash: cashDigest.nullable(),
  supplier: z.object({ id, name: label }).strict().nullable(),
  category: z.object({ id, name: label, revision: z.number().int().positive() }).strict().nullable(),
  receiptSource: z.object({ id, label, date, money: FinanceMoneySchema,
    revision: z.number().int().positive(), sha256: cashDigest }).strict().nullable(),
}).strict()
export const FinanceCashEffectReceiptSchema = z.object({ key: id, resultId: id,
  movements: z.array(effectMovement.extend({ id }).strict()).max(3), opening: effectOpening.nullable(),
  voidedReceipt: z.object({ id, revision: z.number().int().positive(), sha256: cashDigest }).strict().nullable(),
}).strict()
export const FinanceCashEffectProposalSchema = z.object({ id, key: id, organizationId: id, teamId: id, approverId: id,
  operation: z.nativeEnum(FinanceCashEffectOperations), status: z.enum(['pending', 'completed', 'declined', 'cancelled', 'expired']),
  expiresAt: z.string().datetime(), review: FinanceCashEffectReviewSchema, intentHash: cashDigest,
  receipt: FinanceCashEffectReceiptSchema.nullable(),
}).strict().refine(row => row.operation === FinanceCashEffectOperations[row.review.command.action]
  && (row.status === 'completed' ? row.receipt?.key === row.id : row.receipt === null))
export type FinanceCashEffectProposal = z.infer<typeof FinanceCashEffectProposalSchema>
export type FinanceCashEffectReview = z.infer<typeof FinanceCashEffectReviewSchema>

export function cashEffectProposalPath(command: FinanceCashEffectCommand, proposalId: string) {
  const base = '/finance/live/cash/'
  const path = command.action === 'account' ? 'accounts' : command.action === 'voidReceipt' ? 'receipts/' + command.receiptId
    : command.action === 'reverseEntry' ? 'transactions/' + command.entryId : 'transactions'
  return `${base}${path}?proposal=${proposalId}`
}

export function cashEffectReceiptPath(proposal: FinanceCashEffectProposal) {
  const { receipt, review: { command } } = proposal
  if (!receipt) return null
  const area = command.action === 'account' ? 'accounts' : command.action === 'voidReceipt' ? 'receipts' : 'transactions'
  return `/finance/live/cash/${area}/${receipt.resultId}`
}
export const FinanceCashRequestSchema = z.object({ key: id, command: FinanceCashCommandSchema }).strict()
export const FinanceCashResultSchema = z.object({ key: id, resultId: id }).strict()
export const FinanceCashSupplierConflictSchema = z.object({ organizationId: id, teamId: id, supplierId: id }).strict()
export const FinanceCashAreaSchema = z.enum(['accounts', 'transactions', 'receipts', 'suppliers',
  'reconciliation', 'schedules', 'templates', 'reports', 'preferences'])
export type FinanceCashArea = z.infer<typeof FinanceCashAreaSchema>
export const FinanceCashQuerySchema = z.object({ area: FinanceCashAreaSchema,
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  search: z.string().trim().max(160).default(''), accountId: id.optional(), entryId: id.optional(), scheduleId: id.optional(),
  templateId: id.optional(), activeOnly: z.literal('true').optional(), currency: FinanceCurrencySchema.optional(), since: date.optional(),
  until: date.optional(), statementView: z.enum(['statements', 'matched', 'unmatched']).optional(),
  includeScheduleName: z.literal('true').optional(),
  receiptStatus: z.union([FinanceCashReceiptStatusSchema, z.literal('auto')]).optional(),
  categoryId: id.optional(), tagId: id.optional(),
  statementId: id.optional(), lineId: id.optional(), candidateFor: id.optional(),
  lineHistoryPage: z.coerce.number().int().min(1).max(1000000).optional(),
  candidateGroup: z.literal('true').optional(),
}).strict().refine(q => !q.since || !q.until || q.since <= q.until)
  .refine(q => q.area === 'reconciliation' || (!q.statementView && !q.statementId && !q.lineId && !q.candidateFor))
  .refine(q => !q.candidateFor || (!q.statementId && !q.lineId && !q.statementView))
  .refine(q => !q.candidateGroup || q.candidateFor)
  .refine(q => !q.lineHistoryPage || (q.lineId && q.statementView !== 'statements'))
  .refine(q => !q.includeScheduleName || (q.area === 'transactions' && q.scheduleId))
  .refine(q => !q.receiptStatus || q.area === 'receipts')
  .refine(q => !q.templateId || q.area === 'templates')
  .refine(q => !q.entryId || q.area === 'transactions')
  .refine(q => (!q.activeOnly && !q.currency) || q.area === 'accounts')
  .refine(q => !q.scheduleId || q.area === 'schedules' || q.area === 'transactions')
  .refine(q => q.area === 'transactions' || (!q.categoryId && !q.tagId))
export type FinanceCashQuery = z.infer<typeof FinanceCashQuerySchema>
export const FINANCE_CASH_PAGE_SIZE = 25

// The stable row shape is also consumed by the interface catalogue presenter.
// A record's currency travels with its exact decimal, including zero-decimal currencies.
const row = z.object({ id: z.string(), title: z.string(), account: z.string().optional(),
  payableBill: z.object({ id, supplierId: id }).strict().optional(),
  accountId: id.optional(), reference: z.string().optional(), date: date.optional(),
  currency: FinanceCurrencySchema.optional(), amount: z.string().optional(),
  incoming: z.string().optional(), outgoing: z.string().optional(), matched: z.boolean().optional(),
  nextDate: date.nullable().optional(), filename: z.string().optional(),
  receiptStatus: FinanceCashReceiptStatusSchema.optional(),
  schedule: FinanceCashScheduleDetailsSchema.optional(),
  destinationId: id.optional(), destinationCurrency: FinanceCurrencySchema.optional(),
  receivedAmount: FinanceAmountSchema.optional(), feeAmount: FinanceAmountSchema.optional(),
  transferFeeId: id.optional(), transferFeeForId: id.optional(),
  template: z.object({ kind: z.enum(['income', 'expense', 'transfer']), revision: z.number().int().positive(),
    description: label, supplierId: id.optional(), supplier: label.optional(), categoryId: id.optional(),
    unavailable: z.boolean() }).strict().optional(),
  statement: FinanceCashStatementSchema.optional(),
  locked: z.boolean().optional(),
  source: z.object({ statementId: id, filename: label.nullable(), endDate: date,
    row: z.number().int().min(2) }).strict().optional(),
  matchedEntries: z.array(z.object({ id, description: label, date, amount: z.string() }).strict())
    .min(1).max(FINANCE_STATEMENT_MATCH_LIMIT).optional(),
  matchHistory: FinanceCashBankMatchHistorySchema.optional(),
  unit: z.string().optional(), interval: z.number().int().optional(), archived: z.boolean().optional(),
  opening: z.string().optional(), receiptId: id.optional(), scheduleId: id.optional(), statementLineId: id.optional(),
  transferEntryId: id.optional(), transferAccount: z.string().optional(),
  reversesId: id.optional(), reversedById: id.optional(), canReverse: z.boolean().optional(),
  kind: z.enum(['entry', 'transfer', 'transferFee', 'reversal', 'reversed']).optional() }).strict()
export type FinanceCashRow = z.infer<typeof row>
const occurrenceHistoryRow = z.object({ date, status: z.enum(['posted', 'skipped']), title: label,
  amount: z.string(), currency: FinanceCurrencySchema, entryId: optionalId }).strict()
export type FinanceCashScheduleHistoryRow = z.infer<typeof occurrenceHistoryRow>
export const FinanceCashPageSchema = z.object({ organizationId: id, teamId: id, area: FinanceCashAreaSchema,
  read: z.literal(true), write: z.boolean(), reconcile: z.boolean(),
  selectedReceiptStatus: FinanceCashReceiptStatusSchema.optional(), scheduleName: label.optional(),
  selectedAccount: row.optional(), selectedEntry: row.optional(),
  preferredCurrency: FinanceCurrencySchema.nullable(), page: z.number().int().positive(),
  total: z.number().int().nonnegative(), rows: z.array(row).max(FINANCE_CASH_PAGE_SIZE),
  scheduleHistory: z.object({ rows: z.array(occurrenceHistoryRow).max(FINANCE_CASH_PAGE_SIZE),
    total: z.number().int().nonnegative() }).strict().optional() }).strict()
export type FinanceCashPage = z.infer<typeof FinanceCashPageSchema>

export const FinanceCashRoleSchema = z.enum(['reader', 'bookkeeper'])
export type FinanceCashRole = z.infer<typeof FinanceCashRoleSchema>
export const financeCashRoleActions = {
  reader: ['view'],
  bookkeeper: ['view', 'create', 'edit', 'link'],
} as const
export const FinanceRoleChangeSchema = z.object({
  teamId: z.string().uuid(), userId: z.string().uuid(),
  previous: FinanceCashRoleSchema.nullable(), role: FinanceCashRoleSchema.nullable(),
}).strict()
export const FinanceTeamAccessSchema = z.object({
  teamId: z.string().uuid(), roles: FinanceCashRoleSchema.array(),
  members: z.array(z.object({ userId: z.string().uuid(), displayName: z.string().nullable(),
    role: FinanceCashRoleSchema.nullable() }).strict()),
}).strict()
