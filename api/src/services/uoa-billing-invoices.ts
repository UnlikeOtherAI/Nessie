import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  BILLING_CUSTOMER_INVOICES_DETAIL_PATH,
  BILLING_CUSTOMER_INVOICES_DOWNLOAD_PATH,
  BILLING_CUSTOMER_INVOICES_LIST_PATH,
  type BillingOrganisationFinancialTypes,
} from '@unlikeotherai/billing-statement-protocol'

import {
  createUoaOrganisationBillingClient,
  invalidUoaBillingResponse,
  UoaBillingError,
  type UoaBillingClientDeps,
} from './uoa-billing-client.js'
import { parseOrganisationFinancial } from './uoa-billing-organisation-protocol.js'
import { organisationHistorySubject, matchesHistorySubject, type BillingHistoryMode } from './uoa-billing-history.js'

type BillingPrisma = Pick<PrismaClient, 'user' | 'team' | 'organization'>
type InvoicesList = BillingOrganisationFinancialTypes['invoices_list_response']
type InvoiceDetail = BillingOrganisationFinancialTypes['invoice_detail_response']
const matchesInvoice = (invoice: InvoicesList['invoices'][number], organisationId: string): boolean =>
  invoice.scope.organisation_id === organisationId
  && (invoice.scope.scope_type === 'organisation' ? invoice.scope.team_id === null : invoice.scope.team_id !== null)
  && invoice.product_identifiers.length > 0

export const listUoaBillingInvoices = async (
  prisma: BillingPrisma,
  actor: AuthorizedActionContext,
  chargeMonth: string,
  cursor?: string,
  deps?: UoaBillingClientDeps,
  mode?: BillingHistoryMode,
): Promise<InvoicesList> => {
  const client = await createUoaOrganisationBillingClient(prisma, actor, deps)
  const subject = organisationHistorySubject(client, mode)
  const value = parseOrganisationFinancial('invoices_list_response', await client.post(
    BILLING_CUSTOMER_INVOICES_LIST_PATH,
    { ...subject, charge_month: chargeMonth, limit: 24, ...(cursor ? { cursor } : {}) },
  ))
  if (!value || !matchesHistorySubject(value.subject, subject)
    || value.charge_month !== chargeMonth
    || !value.invoices.every((invoice) => invoice.charge_month === chargeMonth
      && matchesInvoice(invoice, subject.organisation_id))) {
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
  mode?: BillingHistoryMode,
): Promise<InvoiceDetail> => {
  const client = await createUoaOrganisationBillingClient(prisma, actor, deps)
  const subject = organisationHistorySubject(client, mode)
  const value = parseOrganisationFinancial('invoice_detail_response', await client.post(
    BILLING_CUSTOMER_INVOICES_DETAIL_PATH,
    { ...subject, invoice_id: invoiceId, ...(chargeMonth ? { charge_month: chargeMonth } : {}) },
  ))
  if (!value || value.invoice_id !== invoiceId || !matchesInvoice(value, subject.organisation_id)
    || (chargeMonth && value.charge_month !== chargeMonth)
    || (value.document && (value.document.download_action.path
      !== BILLING_CUSTOMER_INVOICES_DOWNLOAD_PATH
      || value.document.download_action.method !== 'POST'
      || !matchesHistorySubject(value.document.download_action.body, subject, true)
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
  mode?: BillingHistoryMode,
): Promise<{ bytes: Buffer; contentType: 'application/pdf'; filename: string }> => {
  const detail = await getUoaBillingInvoice(prisma, actor, invoiceId, undefined, deps, mode)
  if (!detail.document_available || !detail.document
    || detail.document.document_id !== documentId) {
    throw new UoaBillingError('UOA_BILLING_ACTION_UNAVAILABLE',
      'This legal invoice is not available yet.', 409)
  }
  const client = await createUoaOrganisationBillingClient(prisma, actor, deps)
  const result = await client.postDocument(BILLING_CUSTOMER_INVOICES_DOWNLOAD_PATH,
    detail.document.download_action.body)
  if (result.contentType !== 'application/pdf') {
    return invalidUoaBillingResponse('an incorrect legal invoice document format')
  }
  return { ...result, contentType: 'application/pdf',
    filename: `invoice-${detail.invoice_id.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf` }
}
