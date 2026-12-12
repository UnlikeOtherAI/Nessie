import { z } from 'zod'
import { APPROVAL_ACTIONS } from './approval-records.js'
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
  fence.extend({ action: z.literal('payment'), amount: positive, accountId: id, existingEntryId: id.optional() }).strict(),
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
export const FinancePayableProposalQuerySchema = FinancePayableQuerySchema.pick({ supplierId: true, billId: true })
export const FinancePayableEntryQuerySchema = FinancePayableQuerySchema.required({ billId: true }).extend({
  search: z.string().trim().max(120).default(''),
}).strict()
export const FinancePayableEntrySchema = z.object({
  id, accountId: id, accountName: z.string(), date, bookedOn: date, description: z.string(), money: FinanceMoneySchema,
}).strict()
export type FinancePayableEntry = z.infer<typeof FinancePayableEntrySchema>
export const FinancePayableEntryPageSchema = z.object({
  organizationId: id, teamId: id, billId: id, page: z.number().int().positive(),
  total: z.number().int().nonnegative(), entries: z.array(FinancePayableEntrySchema),
}).strict()

export const FinancePayableEffectReceiptSchema = z.object({
  key: id, billId: id, actorId: id, revision: z.number().int().positive(),
  adjustmentId: id.nullable(), entryId: id.nullable(),
}).strict()
export type FinancePayableEffectReceipt = z.infer<typeof FinancePayableEffectReceiptSchema>

export const FinancePayableProposalReviewSchema = z.object({
  action: z.enum(['bill', 'credit', 'payment', 'reversal', 'reverseCredit', 'voidBill']),
  bookId: id,
  supplier: z.object({ id, name: z.string(), reference: z.string() }).strict(),
  bill: z.object({ id, reference, revision: z.number().int().positive() }).strict().nullable(),
  originalAdjustment: z.object({ id, reference, date }).strict().nullable(),
  sourceReceipt: z.object({ id, label: z.string(), revision: z.number().int().positive(),
    originalSha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict().nullable(),
  account: z.object({ id, name: z.string() }).strict().nullable(),
  reference, date, dueOn: date,
  amount: FinanceMoneySchema,
  currentOutstanding: FinanceMoneySchema,
  resultingOutstanding: FinanceMoneySchema,
  cashEffect: FinanceMoneySchema.nullable(),
  existingDebit: FinancePayableEntrySchema.optional(),
}).strict()

export const FinancePayableProposalSchema = z.object({
  id, key: id, organizationId: id, teamId: id, approverId: id,
  operation: z.enum([
    APPROVAL_ACTIONS.financePayableBill, APPROVAL_ACTIONS.financePayableCredit, APPROVAL_ACTIONS.financePayablePayment,
    APPROVAL_ACTIONS.financePayableReversal, APPROVAL_ACTIONS.financePayableReverseCredit,
    APPROVAL_ACTIONS.financePayableVoidBill,
  ]),
  intentHash: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.string().datetime(),
  status: z.enum(['pending', 'completed', 'declined', 'cancelled', 'expired']),
  review: FinancePayableProposalReviewSchema,
  receipt: FinancePayableEffectReceiptSchema.nullable(),
}).strict()
export type FinancePayableProposal = z.infer<typeof FinancePayableProposalSchema>

const bill = z.object({
  id, reference, sourceReceiptId: id.nullable(), issuedOn: date, dueOn: date,
  total: FinanceMoneySchema, due: FinanceMoneySchema,
  revision: z.number().int().positive(), voidedOn: date.nullable(),
}).strict()
const adjustment = z.object({
  id, kind: z.enum(['credit', 'payment', 'reversal', 'credit_reversal', 'void']), reference, date, money: FinanceMoneySchema,
  entryId: id.nullable(), canReverse: z.boolean(), reversesReference: reference.optional(),
  operation: z.object({ key: id, actorId: id }).strict().nullable().default(null),
  allocation: z.boolean().optional(),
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

export const UnpaidBillQuerySchema = FinancePayableQuerySchema.pick({ page: true }).extend({
  since: date.optional(), until: date.optional(),
}).strict().refine(({ since, until }) => !since || !until || since <= until, { path: ['until'] })
export type UnpaidBillQuery = z.infer<typeof UnpaidBillQuerySchema>
export const UnpaidBillPageSchema = FinancePayablePageSchema.pick({
  organizationId: true, teamId: true, page: true, count: true, balances: true,
}).extend({
  since: date.optional(), until: date.optional(),
  bills: z.array(bill.pick({ id: true, reference: true, dueOn: true, total: true, due: true })
    .extend({ supplierId: id, supplierName: z.string() })),
})
export type UnpaidBillPage = z.infer<typeof UnpaidBillPageSchema>
