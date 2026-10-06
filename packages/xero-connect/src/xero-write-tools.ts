import {
  billIdempotencyKey,
  canonicalBillOrder,
  draftBillChange,
  draftBillRecord,
} from './xero-bill-body.js'
import { sendXeroRequest, xeroAccountingUrl, type XeroOutcome, type XeroSession } from './xero-client.js'
import type { BillDraftCreateInput, BillDraftUpdateInput, ContactCreateInput } from './xero-inputs.js'
import { XeroRequestRefusedError } from './xero-request-policy.js'
import { amount, listOf, readRecordOutcome, text, type JsonRecord } from './xero-responses.js'
import { failure, outcomeFailure, respond, type XeroToolResult } from './xero-tool-results.js'

/**
 * The three writes: a contact, draft supplier bills, and a change to a draft
 * supplier bill. Every write asks Xero for one result per record
 * (`summarizeErrors=false`), so a batch says which records failed and why.
 */

export const DRAFT_NOTE = 'Drafts only: nothing was approved, sent or paid. A person approves and pays in Xero.'

const ITEMISED = { summarizeErrors: 'false' }
const ITEMISED_AMOUNTS = { summarizeErrors: 'false', unitdp: '4' }

const draftSummary = (bill: JsonRecord) => ({
  billId: text(bill.InvoiceID),
  reference: text(bill.InvoiceNumber),
  status: text(bill.Status),
  currency: text(bill.CurrencyCode),
  total: amount(bill.Total),
})

export const contactCreate = async (session: XeroSession, input: ContactCreateInput): Promise<XeroToolResult> => {
  const outcome = await sendXeroRequest(session, {
    method: 'PUT',
    url: xeroAccountingUrl('/Contacts', ITEMISED),
    json: {
      Contacts: [{
        Name: input.name,
        ...(input.taxNumber !== undefined ? { TaxNumber: input.taxNumber } : {}),
        ...(input.email !== undefined ? { EmailAddress: input.email } : {}),
      }],
    },
  })
  if (outcome.kind !== 'ok') return outcomeFailure(outcome)
  const result = readRecordOutcome(listOf(outcome.data, 'Contacts')[0])
  if (!result.ok) return failure(`Xero did not create the contact: ${result.errors.join(' ')}`)
  return respond(session, {
    contact: { contactId: text(result.record.ContactID), name: text(result.record.Name) },
    ...(result.warnings.length > 0 ? { warnings: result.warnings } : {}),
  })
}

export const billDraftCreate = async (session: XeroSession, input: BillDraftCreateInput): Promise<XeroToolResult> => {
  if (!session.tenantId) return failure('No Xero organisation is chosen for this connection yet.')
  const bills = canonicalBillOrder(input.bills)
  const outcome = await sendXeroRequest(session, {
    method: 'PUT',
    url: xeroAccountingUrl('/Invoices', ITEMISED_AMOUNTS),
    json: { Invoices: bills.map(draftBillRecord) },
    idempotencyKey: billIdempotencyKey(session.tenantId, bills.map((bill) => bill.sourceKey)),
  })
  if (outcome.kind !== 'ok') return outcomeFailure(outcome)
  // Xero answers record by record, in the order sent.
  const answered = listOf(outcome.data, 'Invoices')
  const bySourceKey = new Map(bills.map((bill, index) => [bill.sourceKey, readRecordOutcome(answered[index])]))
  const results = input.bills.map((bill) => {
    const result = bySourceKey.get(bill.sourceKey) ?? readRecordOutcome(undefined)
    return result.ok
      ? {
        sourceKey: bill.sourceKey,
        outcome: 'created',
        ...draftSummary(result.record),
        ...(result.warnings.length > 0 ? { warnings: result.warnings } : {}),
      }
      : { sourceKey: bill.sourceKey, outcome: 'failed', errors: result.errors }
  })
  const failed = results.filter((result) => result.outcome === 'failed').length
  return respond(session, {
    created: results.length - failed,
    failed,
    results,
    note: DRAFT_NOTE,
  }, failed === 0)
}

/** The refusal a stored bill decided, in words that name it. */
export const notADraftBill = (error: unknown): XeroToolResult | null => {
  if (!(error instanceof XeroRequestRefusedError) || error.stored === null) return null
  if (error.stored === 'missing') return failure('Xero has no such bill.')
  const { type, status } = error.stored
  return failure(type === 'ACCPAY'
    ? `That bill is ${status}, not a draft, so it is not changed. Only a person can change it in Xero now.`
    : 'That record is not a supplier bill, so it is not changed.')
}

export const billDraftUpdate = async (session: XeroSession, input: BillDraftUpdateInput): Promise<XeroToolResult> => {
  let outcome: XeroOutcome
  try {
    // This explicitly draft-named tool reads the bill before changing it.
    outcome = await sendXeroRequest(session, {
      method: 'POST',
      url: xeroAccountingUrl('/Invoices', ITEMISED_AMOUNTS),
      json: { Invoices: [draftBillChange(input)] },
      draftBillIds: [input.billId],
    })
  } catch (error) {
    const refused = notADraftBill(error)
    if (refused) return refused
    throw error
  }
  if (outcome.kind !== 'ok') return outcomeFailure(outcome)
  const result = readRecordOutcome(listOf(outcome.data, 'Invoices')[0])
  if (!result.ok) return failure(`Xero did not change the bill: ${result.errors.join(' ')}`)
  return respond(session, {
    bill: draftSummary(result.record),
    ...(result.warnings.length > 0 ? { warnings: result.warnings } : {}),
    note: DRAFT_NOTE,
  })
}
