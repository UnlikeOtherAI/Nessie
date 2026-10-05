import { createHash } from 'node:crypto'

import type { BillDraftUpdateInput, BillLine, DraftBill } from './xero-inputs.js'

/**
 * The only place a Xero bill body is built. It writes `Type: 'ACCPAY'` and
 * `Status: 'DRAFT'` itself, every time: no tool input carries either, and the
 * request allow-list refuses any other value anyway.
 */

const SUPPLIER_BILL = 'ACCPAY'
const DRAFT = 'DRAFT'

const lineItem = (line: BillLine): Record<string, unknown> => ({
  Description: line.description,
  Quantity: line.quantity ?? 1,
  UnitAmount: line.unitAmount,
  ...(line.accountCode !== undefined ? { AccountCode: line.accountCode } : {}),
  ...(line.taxType !== undefined ? { TaxType: line.taxType } : {}),
})

const lineAmountTypes = (amountsIncludeTax: boolean): string => (amountsIncludeTax ? 'Inclusive' : 'Exclusive')

/** A new supplier bill. A bill's reference is its `InvoiceNumber`: that is the field Xero shows as Reference. */
export const draftBillRecord = (bill: DraftBill): Record<string, unknown> => ({
  Type: SUPPLIER_BILL,
  Status: DRAFT,
  Contact: { ContactID: bill.contactId },
  Date: bill.date,
  ...(bill.dueDate !== undefined ? { DueDate: bill.dueDate } : {}),
  ...(bill.reference !== undefined ? { InvoiceNumber: bill.reference } : {}),
  ...(bill.currency !== undefined ? { CurrencyCode: bill.currency } : {}),
  LineAmountTypes: lineAmountTypes(bill.amountsIncludeTax),
  LineItems: bill.lines.map(lineItem),
})

/** A change to an existing draft: its id, the two fixed fields, and only what the caller names. */
export const draftBillChange = (input: BillDraftUpdateInput): Record<string, unknown> => ({
  InvoiceID: input.billId,
  Type: SUPPLIER_BILL,
  Status: DRAFT,
  ...(input.contactId !== undefined ? { Contact: { ContactID: input.contactId } } : {}),
  ...(input.date !== undefined ? { Date: input.date } : {}),
  ...(input.dueDate !== undefined ? { DueDate: input.dueDate } : {}),
  ...(input.reference !== undefined ? { InvoiceNumber: input.reference } : {}),
  ...(input.currency !== undefined ? { CurrencyCode: input.currency } : {}),
  ...(input.amountsIncludeTax !== undefined ? { LineAmountTypes: lineAmountTypes(input.amountsIncludeTax) } : {}),
  ...(input.lines !== undefined ? { LineItems: input.lines.map(lineItem) } : {}),
})

/** Bills in one canonical order, so the same purchases always make the same request. */
export const canonicalBillOrder = (bills: readonly DraftBill[]): DraftBill[] =>
  [...bills].sort((left, right) => (left.sourceKey < right.sourceKey ? -1 : left.sourceKey > right.sourceKey ? 1 : 0))

/**
 * The `Idempotency-Key` of one create: the organisation and the purchases'
 * `sourceKey`s, so a crash and a retry — or the same batch in another order —
 * send the same key and Xero answers the second with the first's result.
 */
export const billIdempotencyKey = (tenantId: string, sourceKeys: readonly string[]): string => {
  const material = ['nessie.xero.bill_draft_create.v1', tenantId, ...[...sourceKeys].sort()].join('\n')
  return `nessie-bills-${createHash('sha256').update(material).digest('hex')}`
}
