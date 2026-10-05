import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  BILLING_CUSTOMER_INVOICES_DETAIL_PATH,
  BILLING_CUSTOMER_INVOICES_DOWNLOAD_PATH,
  BILLING_CUSTOMER_INVOICES_LIST_PATH,
  type BillingCustomerInvoiceDetailV1,
  type BillingCustomerInvoiceSummaryV1,
  type BillingCustomerInvoicesListV1,
} from '@unlikeotherai/billing-statement-protocol'

import {
  createUoaBillingClient,
  createUoaBillingSubjectBody,
  invalidUoaBillingResponse,
  UoaBillingError,
  type UoaBillingClientDeps,
} from './uoa-billing-client.js'
import {
  parseBillingCustomerInvoiceDetailV1,
  parseBillingCustomerInvoicesListV1,
} from './uoa-billing-protocol.js'

type BillingPrisma = Pick<PrismaClient, 'productAccountLink' | 'team'>
type Subject = ReturnType<typeof createUoaBillingSubjectBody>

const matchesSubject = (value: Record<string, string>, subject: Subject): boolean =>
  Object.entries(subject).every(([key, expected]) => value[key] === expected)

const matchesInvoice = (
  invoice: BillingCustomerInvoiceSummaryV1,
  subject: Subject,
): boolean => invoice.scope.organisation_id === subject.organisation_id
  && (invoice.scope.scope_type === 'organisation'
    ? invoice.scope.team_id === null
    : invoice.scope.team_id === subject.team_id)
  && invoice.product_identifiers.length > 0
  && invoice.product_identifiers.every((product) => product === subject.product)

export const listUoaBillingInvoices = async (
  prisma: BillingPrisma,
  actor: AuthorizedActionContext,
  chargeMonth: string,
  cursor?: string,
  deps?: UoaBillingClientDeps,
): Promise<BillingCustomerInvoicesListV1> => {
  const client = await createUoaBillingClient(prisma, actor, deps)
  const subject = createUoaBillingSubjectBody(client.subject)
  const value = parseBillingCustomerInvoicesListV1(await client.post(
    BILLING_CUSTOMER_INVOICES_LIST_PATH,
    { ...subject, charge_month: chargeMonth, limit: 24, ...(cursor ? { cursor } : {}) },
  ))
  if (!value || !matchesSubject(value.subject, subject)
    || value.charge_month !== chargeMonth
    || !value.invoices.every((invoice) => invoice.charge_month === chargeMonth
      && matchesInvoice(invoice, subject))) {
    return invalidUoaBillingResponse('an invoice list outside the selected billing scope')
  }
  return value
}

export const getUoaBillingInvoice = async (
  prisma: BillingPrisma,
  actor: AuthorizedActionContext,
  invoiceId: string,
  chargeMonth?: string,
  deps?: UoaBillingClientDeps,
): Promise<BillingCustomerInvoiceDetailV1> => {
  const client = await createUoaBillingClient(prisma, actor, deps)
  const subject = createUoaBillingSubjectBody(client.subject)
  const value = parseBillingCustomerInvoiceDetailV1(await client.post(
    BILLING_CUSTOMER_INVOICES_DETAIL_PATH,
    { ...subject, invoice_id: invoiceId, ...(chargeMonth ? { charge_month: chargeMonth } : {}) },
  ))
  if (!value || value.invoice_id !== invoiceId || !matchesInvoice(value, subject)
    || (chargeMonth && value.charge_month !== chargeMonth)
    || (value.document && (value.document.download_action.path
      !== BILLING_CUSTOMER_INVOICES_DOWNLOAD_PATH
      || value.document.download_action.method !== 'POST'
      || !matchesSubject(value.document.download_action.body, subject)
      || value.document.download_action.body.invoice_id !== invoiceId
      || value.document.download_action.body.document_id !== value.document.document_id))) {
    return invalidUoaBillingResponse('an invoice detail outside the selected billing scope')
  }
  return value
}

export const downloadUoaBillingInvoice = async (
  prisma: BillingPrisma,
  actor: AuthorizedActionContext,
  invoiceId: string,
  documentId: string,
  deps?: UoaBillingClientDeps,
): Promise<{ bytes: Buffer; contentType: 'application/pdf'; filename: string }> => {
  const detail = await getUoaBillingInvoice(prisma, actor, invoiceId, undefined, deps)
  if (!detail.document_available || !detail.document
    || detail.document.document_id !== documentId) {
    throw new UoaBillingError('UOA_BILLING_ACTION_UNAVAILABLE',
      'This legal invoice is not available yet.', 409)
  }
  const client = await createUoaBillingClient(prisma, actor, deps)
  const result = await client.postDocument(BILLING_CUSTOMER_INVOICES_DOWNLOAD_PATH,
    detail.document.download_action.body)
  if (result.contentType !== 'application/pdf') {
    return invalidUoaBillingResponse('an incorrect legal invoice document format')
  }
  return { ...result, contentType: 'application/pdf',
    filename: `invoice-${detail.invoice_id.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf` }
}
