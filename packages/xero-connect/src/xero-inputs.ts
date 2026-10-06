import { z } from 'zod'

/**
 * What each Xero tool accepts. Every object is `.strict()`, so a key the tool
 * does not name is refused before anything is sent, and no write tool names a
 * status, a type, a payment or an approval: a bill's `Type` and `Status` are
 * written by the builder, never taken from a caller. `bills_list` alone takes
 * statuses, as a filter on what it reads.
 */

const GUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/

/** A Xero (or Nessie attachment) id; normalised to the lower case Xero uses. */
export const IdSchema = z.string().regex(GUID, 'must be an id (a GUID)').transform((value) => value.toLowerCase())

const isCalendarDate = (value: string): boolean => {
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export const DateSchema = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date as YYYY-MM-DD')
  .refine(isCalendarDate, 'must be a real calendar date')

const hasAtMostFourDecimals = (value: number): boolean =>
  Math.abs(value * 10_000 - Math.round(value * 10_000)) < 1e-6

const MoneySchema = z.number().finite()
  .refine((value) => Math.abs(value) <= 1_000_000_000_000, 'is too large')
  .refine(hasAtMostFourDecimals, 'has more than four decimal places')

/** Printable ASCII, the characters Xero allows in a bill's reference. */
const ReferenceSchema = z.string().trim().min(1).max(255).regex(/^[\x20-\x7e]+$/, 'must be printable ASCII')

const CodeSchema = (max: number) => z.string().trim().min(1).max(max).regex(/^[A-Za-z0-9 ._-]+$/, 'has characters Xero does not use')

const CurrencySchema = z.string().regex(/^[A-Z]{3}$/, 'must be a three-letter currency code such as GBP')

export const BillLineSchema = z.object({
  description: z.string().trim().min(1).max(4000),
  quantity: MoneySchema.refine((value) => value !== 0, 'may not be zero').optional(),
  unitAmount: MoneySchema,
  accountCode: CodeSchema(10).optional(),
  taxType: z.string().trim().min(1).max(50).regex(/^[A-Za-z0-9_]+$/, 'must be a tax type from tax_rates_list').optional(),
}).strict()

const BillFieldsShape = {
  contactId: IdSchema,
  date: DateSchema,
  dueDate: DateSchema.optional(),
  reference: ReferenceSchema.optional(),
  currency: CurrencySchema.optional(),
  amountsIncludeTax: z.boolean(),
  lines: z.array(BillLineSchema).min(1).max(100),
}

export const DraftBillSchema = z.object({
  ...BillFieldsShape,
  sourceKey: z.string().trim().min(1).max(200),
}).strict()

export const BillDraftCreateInputSchema = z.object({
  bills: z.array(DraftBillSchema).min(1).max(20),
}).strict().refine(
  (input) => new Set(input.bills.map((bill) => bill.sourceKey)).size === input.bills.length,
  { message: 'each bill needs its own sourceKey', path: ['bills'] },
)

export const BillDraftUpdateInputSchema = z.object({
  billId: IdSchema,
  contactId: BillFieldsShape.contactId.optional(),
  date: DateSchema.optional(),
  dueDate: DateSchema.optional(),
  reference: ReferenceSchema.optional(),
  currency: CurrencySchema.optional(),
  amountsIncludeTax: z.boolean().optional(),
  lines: BillFieldsShape.lines.optional(),
}).strict().refine(
  (input) => Object.entries(input).some(([key, value]) => key !== 'billId' && value !== undefined),
  { message: 'name at least one field to change' },
)

export const BillAttachInputSchema = z.object({
  billId: IdSchema,
  attachmentId: IdSchema,
  fileName: z.string().trim().min(1).max(200).optional(),
}).strict()

export const ContactCreateInputSchema = z.object({
  name: z.string().trim().min(1).max(255),
  taxNumber: CodeSchema(50).optional(),
  email: z.string().trim().email().max(255).optional(),
}).strict()

export const EmptyInputSchema = z.object({}).strict()

export const ListArchivedInputSchema = z.object({
  includeArchived: z.boolean().optional(),
}).strict()

const PageSchema = z.number().int().min(1).max(1000)

export const ContactsSearchInputSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  taxNumber: CodeSchema(50).optional(),
  page: PageSchema.optional(),
}).strict().refine(
  (input) => input.name !== undefined || input.taxNumber !== undefined,
  { message: 'search by name or by taxNumber' },
)

export const BILL_LIST_STATUSES = ['DRAFT', 'SUBMITTED', 'AUTHORISED', 'PAID', 'VOIDED', 'DELETED'] as const

export const BillsListInputSchema = z.object({
  statuses: z.array(z.enum(BILL_LIST_STATUSES)).min(1).max(BILL_LIST_STATUSES.length).optional(),
  contactId: IdSchema.optional(),
  dateFrom: DateSchema.optional(),
  dateTo: DateSchema.optional(),
  reference: ReferenceSchema.optional(),
  page: PageSchema.optional(),
}).strict()

export const BillGetInputSchema = z.object({ billId: IdSchema }).strict()

export type DraftBill = z.infer<typeof DraftBillSchema>
export type BillLine = z.infer<typeof BillLineSchema>
export type BillDraftCreateInput = z.infer<typeof BillDraftCreateInputSchema>
export type BillDraftUpdateInput = z.infer<typeof BillDraftUpdateInputSchema>
export type BillAttachInput = z.infer<typeof BillAttachInputSchema>
export type ContactCreateInput = z.infer<typeof ContactCreateInputSchema>
export type ContactsSearchInput = z.infer<typeof ContactsSearchInputSchema>
export type BillsListInput = z.infer<typeof BillsListInputSchema>
