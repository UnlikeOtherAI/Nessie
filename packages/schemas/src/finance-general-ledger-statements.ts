import { z } from 'zod'
import { ClientCalendarDateSchema as date } from './clients-opening-hours.js'
import { FinanceCurrencySchema as currency } from './finance-money.js'
import { GeneralLedgerReportSchema, GeneralLedgerSequenceSchema as sequence } from './finance-general-ledger.js'

const id = z.string().uuid()
const amount = z.string().regex(/^-?\d+(?:\.\d{1,3})?$(?![\s\S])/)
const selection = {
  from: date, until: date, bookId: id.optional(), throughSequence: sequence.optional(),
}
const validSelection = (value: z.infer<z.ZodObject<typeof selection>>) =>
  value.from <= value.until && (value.bookId === undefined) === (value.throughSequence === undefined)
export const FinanceLedgerStatementQuerySchema = z.object(selection).strict().refine(validSelection)
const pinnedSelection = { ...selection, bookId: id, throughSequence: sequence }
export const FinanceLedgerPinnedStatementQuerySchema = z.object(pinnedSelection).strict().refine(validSelection)
export const FinanceLedgerActivityModeSchema = z.enum(['closing', 'period', 'prior'])
export const FinanceLedgerActivityQuerySchema = z.object({
  ...pinnedSelection, mode: FinanceLedgerActivityModeSchema,
  page: z.coerce.number().int().min(1).max(1000000).default(1),
}).strict().refine(validSelection)
const identity = {
  organizationId: GeneralLedgerReportSchema.shape.organizationId, teamId: GeneralLedgerReportSchema.shape.teamId,
  bookId: id, from: date, until: date, throughSequence: sequence, currency,
}
const activity = z.object({
  id: z.string(), sequence, journalId: id, date, memo: z.string(), side: z.enum(['debit', 'credit']), amount,
  reversesId: id.nullable(),
}).strict()
const account = GeneralLedgerReportSchema.shape.accounts.element
const statementAccount = account.extend({ closingDebit: amount, closingCredit: amount, periodAmount: amount,
  priorAmount: amount, closingAmount: amount })
export const FinanceLedgerStatementSchema = GeneralLedgerReportSchema.extend({
  version: z.literal(1), accounts: z.array(statementAccount),
  balanceSheet: GeneralLedgerReportSchema.shape.balanceSheet.extend({ liabilitiesAndEquity: amount }),
})
export const FinanceLedgerActivitySchema = z.object({
  ...identity, account: statementAccount, mode: FinanceLedgerActivityModeSchema, entries: z.array(activity),
  page: z.number().int().positive(),
  hasNext: z.boolean(),
}).strict()
export type FinanceLedgerStatementQuery = z.infer<typeof FinanceLedgerStatementQuerySchema>
export type FinanceLedgerActivityQuery = z.infer<typeof FinanceLedgerActivityQuerySchema>
export type FinanceLedgerActivityMode = z.infer<typeof FinanceLedgerActivityModeSchema>
export type FinanceLedgerActivity = z.infer<typeof FinanceLedgerActivitySchema>
export type FinanceLedgerStatement = z.infer<typeof FinanceLedgerStatementSchema>
export type FinanceLedgerStatementAccount = z.infer<typeof statementAccount>
