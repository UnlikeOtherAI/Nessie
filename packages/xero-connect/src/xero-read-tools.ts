import { sendXeroRequest, xeroAccountingUrl, type XeroSession } from './xero-client.js'
import type { BillsListInput, ContactsSearchInput } from './xero-inputs.js'
import { amount, isRecord, listOf, text, xeroDate, type JsonRecord } from './xero-responses.js'
import { failure, outcomeFailure, respond, type XeroToolResult } from './xero-tool-results.js'

/**
 * The six reads. Each is one or two GETs under the Accounting API, presented
 * field by field.
 */

const PAGE_SIZE = 50

const read = async (
  session: XeroSession,
  path: string,
  query: Record<string, string | undefined> = {},
): Promise<{ data: unknown } | { result: XeroToolResult }> => {
  const outcome = await sendXeroRequest(session, { method: 'GET', url: xeroAccountingUrl(path, query) })
  return outcome.kind === 'ok' ? { data: outcome.data } : { result: outcomeFailure(outcome) }
}

const activeOnly = (includeArchived: boolean | undefined): string | undefined =>
  includeArchived ? undefined : 'Status=="ACTIVE"'

export const organisationGet = async (session: XeroSession): Promise<XeroToolResult> => {
  const answer = await read(session, '/Organisation')
  if ('result' in answer) return answer.result
  const organisation = listOf(answer.data, 'Organisations')[0]
  if (!organisation) return failure('Xero returned no organisation for this connection.')
  return respond(session, {
    organisation: {
      name: text(organisation.Name),
      legalName: text(organisation.LegalName),
      baseCurrency: text(organisation.BaseCurrency),
      countryCode: text(organisation.CountryCode),
      taxNumber: text(organisation.TaxNumber),
      salesTaxBasis: text(organisation.SalesTaxBasis),
      salesTaxPeriod: text(organisation.SalesTaxPeriod),
      financialYearEnd: {
        day: amount(organisation.FinancialYearEndDay),
        month: amount(organisation.FinancialYearEndMonth),
      },
      organisationType: text(organisation.OrganisationType),
      isDemoCompany: organisation.IsDemoCompany === true,
    },
  })
}

export const accountsList = async (
  session: XeroSession,
  input: { includeArchived?: boolean },
): Promise<XeroToolResult> => {
  const answer = await read(session, '/Accounts', { where: activeOnly(input.includeArchived), order: 'Code ASC' })
  if ('result' in answer) return answer.result
  return respond(session, {
    accounts: listOf(answer.data, 'Accounts').map((account) => ({
      code: text(account.Code),
      name: text(account.Name),
      type: text(account.Type),
      class: text(account.Class),
      taxType: text(account.TaxType),
      status: text(account.Status),
    })),
  })
}

export const taxRatesList = async (
  session: XeroSession,
  input: { includeArchived?: boolean },
): Promise<XeroToolResult> => {
  const answer = await read(session, '/TaxRates', { where: activeOnly(input.includeArchived) })
  if ('result' in answer) return answer.result
  return respond(session, {
    taxRates: listOf(answer.data, 'TaxRates').map((rate) => ({
      name: text(rate.Name),
      taxType: text(rate.TaxType),
      effectiveRate: amount(rate.EffectiveRate),
      appliesToExpenses: rate.CanApplyToExpenses === true,
      status: text(rate.Status),
    })),
  })
}

export const contactsSearch = async (session: XeroSession, input: ContactsSearchInput): Promise<XeroToolResult> => {
  const page = input.page ?? 1
  const answer = await read(session, '/Contacts', {
    // The tax number is checked to [A-Za-z0-9 ._-], so it cannot close the quoted literal.
    ...(input.taxNumber !== undefined ? { where: `TaxNumber=="${input.taxNumber}"` } : {}),
    ...(input.name !== undefined ? { searchTerm: input.name } : {}),
    page: String(page),
    pageSize: String(PAGE_SIZE),
  })
  if ('result' in answer) return answer.result
  const contacts = listOf(answer.data, 'Contacts')
  return respond(session, {
    contacts: contacts.map((contact) => ({
      contactId: text(contact.ContactID),
      name: text(contact.Name),
      taxNumber: text(contact.TaxNumber),
      email: text(contact.EmailAddress),
      isSupplier: contact.IsSupplier === true,
      status: text(contact.ContactStatus),
    })),
    page,
    morePages: contacts.length === PAGE_SIZE,
  })
}

const dateClause = (operator: '>=' | '<=', value: string): string => {
  const [year, month, day] = value.split('-').map(Number)
  return `Date${operator}DateTime(${year},${month},${day})`
}

const billSummary = (bill: JsonRecord) => ({
  billId: text(bill.InvoiceID),
  reference: text(bill.InvoiceNumber),
  contact: isRecord(bill.Contact)
    ? { contactId: text(bill.Contact.ContactID), name: text(bill.Contact.Name) }
    : null,
  date: xeroDate(bill, 'Date'),
  dueDate: xeroDate(bill, 'DueDate'),
  status: text(bill.Status),
  currency: text(bill.CurrencyCode),
  total: amount(bill.Total),
  amountDue: amount(bill.AmountDue),
  hasAttachments: bill.HasAttachments === true,
})

export const billsList = async (session: XeroSession, input: BillsListInput): Promise<XeroToolResult> => {
  const page = input.page ?? 1
  const where = [
    'Type=="ACCPAY"',
    ...(input.dateFrom !== undefined ? [dateClause('>=', input.dateFrom)] : []),
    ...(input.dateTo !== undefined ? [dateClause('<=', input.dateTo)] : []),
  ].join(' AND ')
  const answer = await read(session, '/Invoices', {
    where,
    Statuses: input.statuses?.join(','),
    ContactIDs: input.contactId,
    searchTerm: input.reference,
    order: 'Date DESC',
    page: String(page),
    pageSize: String(PAGE_SIZE),
  })
  if ('result' in answer) return answer.result
  const bills = listOf(answer.data, 'Invoices')
  return respond(session, { bills: bills.map(billSummary), page, morePages: bills.length === PAGE_SIZE })
}

const billLine = (line: JsonRecord) => ({
  description: text(line.Description),
  quantity: amount(line.Quantity),
  unitAmount: amount(line.UnitAmount),
  accountCode: text(line.AccountCode),
  taxType: text(line.TaxType),
  lineAmount: amount(line.LineAmount),
  taxAmount: amount(line.TaxAmount),
})

const attachmentSummary = (attachment: JsonRecord) => ({
  attachmentId: text(attachment.AttachmentID),
  fileName: text(attachment.FileName),
  mimeType: text(attachment.MimeType),
  sizeBytes: amount(attachment.ContentLength),
})

export const billGet = async (session: XeroSession, input: { billId: string }): Promise<XeroToolResult> => {
  const answer = await read(session, `/Invoices/${input.billId}`)
  if ('result' in answer) return answer.result
  const bill = listOf(answer.data, 'Invoices')[0]
  if (!bill) return failure('Xero has no such bill.')
  if (bill.Type !== 'ACCPAY') return failure('That record is a sales invoice, not a supplier bill.')
  let attachments: ReturnType<typeof attachmentSummary>[] = []
  if (bill.HasAttachments === true) {
    const files = await read(session, `/Invoices/${input.billId}/Attachments`)
    if ('result' in files) return files.result
    attachments = listOf(files.data, 'Attachments').map(attachmentSummary)
  }
  return respond(session, {
    bill: {
      ...billSummary(bill),
      amountsIncludeTax: bill.LineAmountTypes === 'Inclusive',
      lines: listOf(bill, 'LineItems').map(billLine),
      subTotal: amount(bill.SubTotal),
      totalTax: amount(bill.TotalTax),
      attachments,
    },
  })
}
