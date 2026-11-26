import { z } from 'zod'
import { FinanceAmountSchema, FinanceCurrencySchema, FinanceMoneySchema } from './finance-money.js'
import { ClientCalendarDateSchema as date } from './clients-opening-hours.js'
import { FinanceCashRecurrenceFields, FinanceCashScheduleDetailsSchema } from './finance-cash-recurrence.js'

export { advanceCashSchedule, cashBusinessDate, cashDate, dayString, FinanceCashSchedulePreviewSchema,
  FINANCE_CASH_MAX_RESUME_SKIPS, nextCashDate, previewCashSchedule } from './finance-cash-recurrence.js'
export type { FinanceCashRecurrence } from './finance-cash-recurrence.js'

const id = z.string().uuid()
const label = z.string().trim().min(1).max(240)
const account = z.object({ accountId: id })
const occurrence = account.extend({ date, description: label, amount: FinanceAmountSchema })
const optionalId = id.nullable()
const scheduleFence = z.object({ scheduleId: id, expectedDate: date,
  expectedRevision: z.number().int().nonnegative().optional() })
const editFence = scheduleFence.extend({ expectedRevision: z.number().int().nonnegative() })
const statementLine = z.object({ externalId: label, date, description: label, amount: FinanceAmountSchema }).strict()
export const FINANCE_RECEIPT_MAX_BYTES = 5 * 1024 * 1024
export const FinanceReceiptMimeSchema = z.enum(['application/pdf', 'image/jpeg', 'image/png'])
export const FinanceCashCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('account'), name: label, date, opening: FinanceMoneySchema }).strict(),
  occurrence.extend({ action: z.literal('entry'), receiptId: optionalId, supplierId: optionalId }).strict(),
  occurrence.extend({ action: z.literal('transfer'), destinationId: id }).strict(),
  z.object({ action: z.literal('supplier'), name: label, reference: z.string().trim().max(240) }).strict(),
  z.object({ action: z.literal('receipt'), label, date, money: FinanceMoneySchema, supplierId: optionalId,
    filename: label, mime: FinanceReceiptMimeSchema,
    original: z.string().min(4).max(4 * Math.ceil(FINANCE_RECEIPT_MAX_BYTES / 3)) }).strict(),
  account.extend({ action: z.literal('import'), lines: z.array(statementLine).min(1).max(1000) }).strict(),
  z.object({ action: z.literal('match'), lineId: id, entryId: optionalId, expectedEntryId: optionalId }).strict(),
  occurrence.extend({ action: z.literal('schedule'), ...FinanceCashRecurrenceFields }).strict(),
  editFence.extend({ action: z.literal('editSchedule'), date, description: label, amount: FinanceAmountSchema,
    ...FinanceCashRecurrenceFields }).strict(),
  scheduleFence.extend({ action: z.literal('postScheduled'), correction: z.object({ amount: FinanceAmountSchema,
    description: label }).strict().optional() }).strict(),
  scheduleFence.extend({ action: z.literal('stopSchedule') }).strict(),
  editFence.extend({ action: z.literal('skipSchedule') }).strict(),
  editFence.extend({ action: z.literal('pauseSchedule') }).strict(),
  editFence.extend({ action: z.literal('resumeSchedule'), missed: z.enum(['review', 'skip']) }).strict(),
  z.object({ action: z.literal('preferences'), currency: FinanceCurrencySchema.nullable() }).strict(),
])
export type FinanceCashCommand = z.infer<typeof FinanceCashCommandSchema>
export const FinanceCashRequestSchema = z.object({ key: id, command: FinanceCashCommandSchema }).strict()
export const FinanceCashResultSchema = z.object({ key: id, resultId: id }).strict()
export const FinanceCashAreaSchema = z.enum(['accounts', 'transactions', 'receipts', 'suppliers',
  'reconciliation', 'schedules', 'reports', 'preferences'])
export type FinanceCashArea = z.infer<typeof FinanceCashAreaSchema>
export const FinanceCashQuerySchema = z.object({ area: FinanceCashAreaSchema,
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  search: z.string().trim().max(160).default(''), accountId: id.optional(), since: date.optional(),
  until: date.optional(), scheduleId: id.optional() }).strict()
  .refine(q => !q.since || !q.until || q.since <= q.until)
  .refine(q => !q.scheduleId || q.area === 'schedules' || q.area === 'transactions')
export type FinanceCashQuery = z.infer<typeof FinanceCashQuerySchema>
export const FINANCE_CASH_PAGE_SIZE = 25

// The stable row shape is also consumed by the interface catalogue presenter.
// A record's currency travels with its exact decimal, including zero-decimal currencies.
const row = z.object({ id: z.string(), title: z.string(), account: z.string().optional(),
  accountId: id.optional(), reference: z.string().optional(), date: date.optional(),
  currency: FinanceCurrencySchema.optional(), amount: z.string().optional(),
  incoming: z.string().optional(), outgoing: z.string().optional(), matched: z.boolean().optional(),
  entryId: id.nullable().optional(), nextDate: date.nullable().optional(), filename: z.string().optional(),
  unit: z.string().optional(), interval: z.number().int().optional(), scheduleId: id.optional(),
  schedule: FinanceCashScheduleDetailsSchema.optional() }).strict()
export type FinanceCashRow = z.infer<typeof row>
const occurrenceHistoryRow = z.object({ date, status: z.enum(['posted', 'skipped']), title: label,
  amount: z.string(), currency: FinanceCurrencySchema, entryId: optionalId }).strict()
export type FinanceCashScheduleHistoryRow = z.infer<typeof occurrenceHistoryRow>
export const FinanceCashPageSchema = z.object({ organizationId: id, teamId: id, area: FinanceCashAreaSchema,
  read: z.literal(true), write: z.boolean(), reconcile: z.boolean(),
  preferredCurrency: FinanceCurrencySchema.nullable(), page: z.number().int().positive(),
  total: z.number().int().nonnegative(), rows: z.array(row).max(FINANCE_CASH_PAGE_SIZE),
  scheduleHistory: z.object({ rows: z.array(occurrenceHistoryRow).max(FINANCE_CASH_PAGE_SIZE),
    total: z.number().int().nonnegative() }).strict().optional() }).strict()
export type FinanceCashPage = z.infer<typeof FinanceCashPageSchema>
