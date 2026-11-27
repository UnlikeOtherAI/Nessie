import { z } from 'zod'
import { ClientCalendarDateSchema as date } from './clients-opening-hours.js'
import { FinanceCurrencySchema, FinanceMoneySchema, FinanceNonnegativeAmountSchema } from './finance-money.js'

const id = z.string().uuid()
const reference = z.string().trim().min(1).max(240)
const positive = FinanceNonnegativeAmountSchema.refine(amount => /[1-9]/.test(amount))
const fence = z.object({ billId: id, expectedRevision: z.number().int().positive(), date, reference })

export const FinancePayableCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('bill'), supplierId: id, reference, issuedOn: date, dueOn: date,
    money: FinanceMoneySchema, sourceReceiptId: id.optional() }).strict(),
  fence.extend({ action: z.literal('credit'), amount: positive }).strict(),
  fence.extend({ action: z.literal('payment'), amount: positive, accountId: id }).strict(),
  fence.extend({ action: z.literal('reversal'), adjustmentId: id }).strict(),
  fence.extend({ action: z.literal('reverseCredit'), adjustmentId: id }).strict(),
  fence.extend({ action: z.literal('voidBill') }).strict(),
])
export type FinancePayableCommand = z.infer<typeof FinancePayableCommandSchema>
export const FinancePayableRequestSchema = z.object({ key: id, command: FinancePayableCommandSchema }).strict()
export const FinancePayableQuerySchema = z.object({
  supplierId: id, billId: id.optional(), page: z.coerce.number().int().min(1).max(1000000).default(1),
}).strict()
export type FinancePayableQuery = z.infer<typeof FinancePayableQuerySchema>

const bill = z.object({
  id, reference, sourceReceiptId: id.nullable(), issuedOn: date, dueOn: date,
  total: FinanceMoneySchema, due: FinanceMoneySchema,
  revision: z.number().int().positive(), voidedOn: date.nullable(),
}).strict()
const adjustment = z.object({
  id, kind: z.enum(['credit', 'payment', 'reversal', 'credit_reversal', 'void']), reference, date, money: FinanceMoneySchema,
  entryId: id.nullable(), canReverse: z.boolean(), reversesReference: reference.optional(),
}).strict()
export const FINANCE_PAYABLE_PAGE_SIZE = 25
export const FinancePayablePageSchema = z.object({
  organizationId: id, teamId: id, write: z.boolean(), page: z.number().int().positive(),
  supplier: z.object({ id, name: z.string(), reference: z.string() }).strict(),
  // A currency total may be larger than the limit for one bill.
  balances: z.array(z.object({ currency: FinanceCurrencySchema,
    amount: z.string().regex(/^[0-9]+(?:\.[0-9]{1,3})?$/),
  }).strict()),
  bills: z.array(bill), count: z.number().int().nonnegative(),
  selectedBill: bill.extend({ adjustments: z.array(adjustment),
    adjustmentCount: z.number().int().nonnegative(), canVoid: z.boolean() }).nullable(),
}).strict()
export type FinancePayablePage = z.infer<typeof FinancePayablePageSchema>
