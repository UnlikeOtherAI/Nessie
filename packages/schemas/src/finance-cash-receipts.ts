import { z } from 'zod'
import { FinanceMoneySchema } from './finance-money.js'
import { FinanceNativeRuleDateSchema as date } from './finance-native-rules.js'

const id = z.string().uuid()
const label = z.string().trim().min(1).max(240)
const revision = z.number().int().positive().max(2147483647)
const receiptNumber = z.string().trim().max(120)

export const FINANCE_RECEIPT_MAX_BYTES = 5 * 1024 * 1024
export const FinanceReceiptMimeSchema = z.enum(['application/pdf', 'image/jpeg', 'image/png'])
export const FinanceCashReceiptStatusSchema = z.enum(['unposted', 'posted', 'voided'])

const details = z.object({
  label,
  date,
  money: FinanceMoneySchema,
  supplierId: id.nullable(),
  receiptNumber: receiptNumber.optional(),
})

export const cashReceiptCommands = [
  details.extend({ action: z.literal('receipt'), filename: label, mime: FinanceReceiptMimeSchema,
    original: z.string().min(4).max(4 * Math.ceil(FINANCE_RECEIPT_MAX_BYTES / 3)) }).strict(),
  details.extend({ action: z.literal('editReceipt'), receiptId: id, expectedRevision: revision }).strict(),
  z.object({ action: z.literal('postReceipt'), receiptId: id, expectedRevision: revision, accountId: id, date }).strict(),
  z.object({ action: z.literal('voidReceipt'), receiptId: id, expectedRevision: revision,
    reason: z.string().trim().min(1).max(500), date: date.optional() }).strict(),
] as const

const snapshot = details.extend({ receiptNumber, supplier: z.string().nullable() }).strict()
const movement = z.object({ id, account: z.string(), date, matched: z.boolean(),
  reversal: z.object({ id, date }).strict().nullable() }).strict()
const commonEvent = z.object({ revision, recordedAt: z.string().datetime() })
export const FinanceCashReceiptDetailSchema = z.object({
  organizationId: id, teamId: id, id, write: z.boolean(), revision,
  ...snapshot.shape,
  filename: label,
  status: FinanceCashReceiptStatusSchema,
  movement: movement.nullable(),
  payableBill: z.object({ id, supplierId: id }).strict().optional(),
  historyPage: z.number().int().positive(),
  historyTotal: z.number().int().nonnegative(),
  history: z.array(z.discriminatedUnion('kind', [
    commonEvent.extend({ kind: z.literal('saved') }).strict(),
    commonEvent.extend({ kind: z.literal('edited'), previous: snapshot }).strict(),
    commonEvent.extend({ kind: z.literal('posted') }).strict(),
    commonEvent.extend({ kind: z.literal('voided'), reason: z.string().min(1).max(500) }).strict(),
  ])).max(25),
}).strict()
export type FinanceCashReceiptDetail = z.infer<typeof FinanceCashReceiptDetailSchema>
export type FinanceCashReceiptSnapshot = z.infer<typeof snapshot>
export const FINANCE_RECEIPT_HISTORY_PAGE_SIZE = 25
