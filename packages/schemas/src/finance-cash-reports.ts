import { z } from 'zod'
import { ClientCalendarDateSchema as date } from './clients-opening-hours.js'
import { FinanceCurrencySchema as currency } from './finance-money.js'
import { FinanceExchangeRateSchema, FinanceReportingTimezoneSchema } from './finance-reporting.js'

const id = z.string().uuid()
const amount = z.string().regex(/^-?[0-9]+(?:\.[0-9]{1,3})?$/)
const periodShape = { since: date, until: date, currency: currency.optional() }
const orderedPeriod = (value: { since: string; until: string }) => value.since <= value.until
export const FinanceReportPeriodSchema = z.object(periodShape).strict().refine(orderedPeriod)
export const FinanceCashReportQuerySchema = z.object({
  ...periodShape,
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  flow: z.enum(['receipts', 'payments', 'transfers']).optional(),
  sourceCurrency: currency.optional(),
}).strict().refine(orderedPeriod)
export const FinanceCashReportExportRequestSchema = z.object({
  key: id, command: FinanceReportPeriodSchema,
}).strict()
export const FinanceCashBalanceSchema = z.object({ currency, amount }).strict()
const totals = z.object({ currency, incoming: amount, outgoing: amount, net: amount }).strict()
const account = z.object({ id, name: z.string(), openedOn: date, currency, opening: amount, balance: amount }).strict()
const source = z.object({ id, accountId: id, account: z.string(), description: z.string(), date, currency, amount,
  flow: z.enum(['receipts', 'payments', 'transfers']), reversesId: id.nullable(), receiptId: id.nullable(),
  transferKey: id.nullable(), reportAmount: amount.nullable(), rate: FinanceExchangeRateSchema.nullable(),
  exclusion: z.enum(['missing_rate', 'out_of_range']).nullable(),
}).strict()
const excludedSection = z.object({
  section: z.enum(['receivables', 'supplier_bills']),
  reason: z.enum(['not_admitted', 'no_native_ledger', 'reader_unavailable', 'population_limit']),
}).strict()
const nativeReceivables = z.object({
  ledgerId: id, knownThrough: z.string().datetime(), effectiveThrough: z.string().datetime(),
  invoices: z.array(z.object({ id, number: z.string(), issueDate: date, dueDate: date.nullable(), currency,
    gross: amount, payments: amount, credits: amount, outstanding: amount }).strict()),
}).strict()
const statement = z.object({ id, accountId: id, account: z.string(), endDate: date, currency, closingAmount: amount,
  filename: z.string().nullable(), contentHash: z.string(), revision: z.number().int().positive(), closed: z.boolean(),
}).strict()
export const FinanceCashExportPayableSchema = z.object({
  id, supplierId: id, reference: z.string(), dueDate: date, issuedOn: date,
  currency, amount, outstanding: amount, supplierName: z.string(), receiptId: id.nullable(),
  voidedOn: date.optional(),
}).strict()
export type FinanceCashExportPayable = z.infer<typeof FinanceCashExportPayableSchema>
export const FinanceCashReportExportSchema = z.object({ id, savedAt: z.string().datetime() }).strict()
const report = z.object({
  organizationId: id, teamId: id, period: FinanceReportPeriodSchema,
  balances: z.array(FinanceCashBalanceSchema), totals: z.array(totals), reporting: totals.nullable(),
  excludedMissingRate: z.number().int().nonnegative(), excludedOutOfRange: z.number().int().nonnegative(),
}).strict()
export const FinanceCashReportPageSchema = report.extend({
  sources: z.array(source), page: z.number().int().positive(), total: z.number().int().nonnegative(),
  canExport: z.boolean(), exports: z.array(FinanceCashReportExportSchema),
})
const exportSections = {
  sources: z.array(source),
  receivables: nativeReceivables.nullable(), statements: z.array(statement),
  payables: z.array(FinanceCashExportPayableSchema).nullable(),
  excludedSections: z.array(excludedSection),
}
export const FinanceCashExportSnapshotSchema = z.discriminatedUnion('version', [
  report.extend({
    version: z.literal(1), savedAt: z.string().datetime(), accounts: z.array(account), ...exportSections,
  }),
  report.extend({
    version: z.literal(2), savedAt: z.string().datetime(),
    accounts: z.array(account.extend({ periodOpening: amount })),
    periodOpeningBalances: z.array(FinanceCashBalanceSchema),
    reportingTimezone: FinanceReportingTimezoneSchema,
    ...exportSections,
  }),
])
export const FinanceCashHomeSchema = z.object({ organizationId: id, teamId: id,
  started: z.boolean(), awaitingEntry: z.number().int().nonnegative(), unmatchedLines: z.number().int().nonnegative(),
}).strict()
export const FinanceCashOverviewSchema = z.object({ organizationId: id, teamId: id, through: date,
  balances: z.array(FinanceCashBalanceSchema),
}).strict()
export type FinanceReportPeriod = z.infer<typeof FinanceReportPeriodSchema>
export type FinanceCashReport = z.infer<typeof FinanceCashReportPageSchema>
export type FinanceCashReportSource = z.infer<typeof source>
export type FinanceCashExportSnapshot = z.infer<typeof FinanceCashExportSnapshotSchema>
export * from './finance-accountant-package.js'
