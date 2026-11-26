import { z } from 'zod'
import { FinanceAmountSchema, FinanceCurrencySchema, FinanceMoneySchema } from './finance-money.js'
import { FinanceNativeRuleDateSchema as date } from './finance-native-rules.js'

const id = z.string().uuid()
const label = z.string().trim().min(1).max(240)
const account = z.object({ accountId: id })
const occurrence = account.extend({ date, description: label, amount: FinanceAmountSchema })
const optionalId = id.nullable()
const statementLine = z.object({ externalId: label, date, description: label, amount: FinanceAmountSchema }).strict()
export const FINANCE_RECEIPT_MAX_BYTES = 5 * 1024 * 1024
export const FinanceReceiptMimeSchema = z.enum(['application/pdf', 'image/jpeg', 'image/png'])
export const FinanceCashCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('account'), name: label, date, opening: FinanceMoneySchema }).strict(),
  account.extend({ action: z.literal('renameAccount'), name: label, expectedName: label }).strict(),
  account.extend({ action: z.literal('archiveAccount') }).strict(),
  account.extend({ action: z.literal('reactivateAccount') }).strict(),
  z.object({ action: z.literal('reverseEntry'), entryId: id, date, description: label }).strict(),
  occurrence.extend({ action: z.literal('entry'), receiptId: optionalId, supplierId: optionalId }).strict(),
  occurrence.extend({ action: z.literal('transfer'), destinationId: id }).strict(),
  z.object({ action: z.literal('supplier'), name: label, reference: z.string().trim().max(240) }).strict(),
  z.object({ action: z.literal('receipt'), label, date, money: FinanceMoneySchema, supplierId: optionalId,
    filename: label, mime: FinanceReceiptMimeSchema,
    original: z.string().min(4).max(4 * Math.ceil(FINANCE_RECEIPT_MAX_BYTES / 3)) }).strict(),
  account.extend({ action: z.literal('import'), lines: z.array(statementLine).min(1).max(1000) }).strict(),
  z.object({ action: z.literal('match'), lineId: id, entryId: optionalId, expectedEntryId: optionalId }).strict(),
  occurrence.extend({ action: z.literal('schedule'), unit: z.enum(['day', 'week', 'month', 'year']),
    interval: z.number().int().min(1).max(365), endsOn: date.nullable(),
    count: z.number().int().min(1).max(10000).nullable() }).strict(),
  z.object({ action: z.literal('postScheduled'), scheduleId: id, expectedDate: date }).strict(),
  z.object({ action: z.literal('stopSchedule'), scheduleId: id, expectedDate: date }).strict(),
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
  search: z.string().trim().max(160).default(''), accountId: id.optional(), entryId: id.optional(), scheduleId: id.optional(),
  activeOnly: z.literal('true').optional(), currency: FinanceCurrencySchema.optional(), since: date.optional(),
  until: date.optional() }).strict()
  .refine(q => !q.since || !q.until || q.since <= q.until)
  .refine(q => (!q.entryId && !q.scheduleId) || q.area === 'transactions')
  .refine(q => (!q.activeOnly && !q.currency) || q.area === 'accounts')
export type FinanceCashQuery = z.infer<typeof FinanceCashQuerySchema>
export const FINANCE_CASH_PAGE_SIZE = 25

// The stable row shape is also consumed by the interface catalogue presenter.
// A record's currency travels with its exact decimal, including zero-decimal currencies.
const row = z.object({ id: z.string(), title: z.string(), account: z.string().optional(),
  accountId: id.optional(), reference: z.string().optional(), date: date.optional(),
  currency: FinanceCurrencySchema.optional(), amount: z.string().optional(),
  incoming: z.string().optional(), outgoing: z.string().optional(), matched: z.boolean().optional(),
  entryId: id.nullable().optional(), nextDate: date.nullable().optional(), filename: z.string().optional(),
  unit: z.string().optional(), interval: z.number().int().optional(), archived: z.boolean().optional(),
  opening: z.string().optional(), receiptId: id.optional(), scheduleId: id.optional(), statementLineId: id.optional(),
  transferEntryId: id.optional(), transferAccount: z.string().optional(),
  reversesId: id.optional(), reversedById: id.optional(), canReverse: z.boolean().optional(),
  kind: z.enum(['entry', 'transfer', 'reversal', 'reversed']).optional() }).strict()
export type FinanceCashRow = z.infer<typeof row>
export const FinanceCashPageSchema = z.object({ organizationId: id, teamId: id, area: FinanceCashAreaSchema,
  read: z.literal(true), write: z.boolean(), reconcile: z.boolean(),
  preferredCurrency: FinanceCurrencySchema.nullable(),
  page: z.number().int().positive(), total: z.number().int().nonnegative(),
  selectedAccount: row.optional(), selectedEntry: row.optional(),
  rows: z.array(row).max(FINANCE_CASH_PAGE_SIZE) }).strict()
export type FinanceCashPage = z.infer<typeof FinanceCashPageSchema>
