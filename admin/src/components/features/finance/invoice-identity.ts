import type { FinanceSession } from './finance-records'
import { updateBusiness, type InvoiceId } from './business-model'

const legacyInvoiceForScreen = (id: string, session?: FinanceSession): InvoiceId | undefined => {
  if (id === 'invoice_history' && session?.records.business.historyInvoiceId) return session.records.business.historyInvoiceId
  if (id === 'calendar_invoice_payment') id = 'invoice_payment'
  if (id === 'invoice_payment' && session) {
    const target = session.records.business.allocations[session.records.business.selectedAllocation ?? 'inv014-original']?.recordId
    if (target?.startsWith('inv')) return target as InvoiceId
  }
  if (id === 'agent_credit') return 'inv014'
  if (id === 'invoice_012') return 'inv012'
  if (['invoice_overdue', 'invoice_013_paid', 'payment_new_013', 'payment_review_013', 'payment_pick_013',
    'payment_link_013', 'agent_reminder', 'reminder_sent', 'reminder_failed', 'reminder_uncertain',
    'reminder_mailbox_reconnect'].includes(id)) return 'inv013'
  if (id.startsWith('invoice_design') || id.startsWith('invoice_remainder') || ['invoice_new', 'invoice_lines',
    'invoice_line_removed', 'invoice_multiline_draft', 'invoice_draft', 'invoice_preview', 'invoice_issue',
    'invoice_issued', 'invoice_issued_preview', 'invoice_issued_pdf_request', 'invoice_issued_pdf_ready',
    'invoice_pdf_request', 'invoice_pdf_ready',
    'invoice_015_current', 'invoice_015_cancel', 'invoice_015_cancelled', 'invoice_015_paid', 'payment_new_015',
    'agent_send', 'agent_sent', 'invoice_delivery_failed', 'invoice_delivery_uncertain', 'invoice_mailbox_reconnect'].includes(id)) return 'inv015'
  if (id === 'invoice' || id.startsWith('invoice_') && !['invoice_settings', 'invoice_filters',
    'invoice_invalid', 'invoice_line_invalid'].includes(id) || id.startsWith('payment_')
    || id.startsWith('paid_') || id.startsWith('customer_refund')) return 'inv014'
  return undefined
}
/** A missing query uses only the authored seed, never the last opened invoice. */
export const invoiceForScreen = (screen: string, session?: FinanceSession): InvoiceId | undefined => {
  const legacy = legacyInvoiceForScreen(screen, session)
  return legacy ? (session?.records.business.selectedInvoiceId ?? legacy) as InvoiceId : undefined
}
export const withInvoiceRoute = (session: FinanceSession, invoiceId?: string): FinanceSession =>
  updateBusiness(session, { selectedInvoiceId: invoiceId,
    error: session.records.business.selectedInvoiceId === invoiceId ? session.records.business.error : undefined })
/** Carry explicit identity on document/task routes and their return addresses. */
export const invoiceNavigationPath = (path: string, session: FinanceSession): string => {
  const url = new URL(path.startsWith('/') ? path : `/finance/${path}`, 'https://nessie.invalid')
  const screen = url.pathname.split('/')[2] ?? ''
  const id = invoiceForScreen(screen, session) ?? (['team_switch', 'offline', 'customer_picker'].includes(screen)
    ? session.records.business.selectedInvoiceId as InvoiceId | undefined : undefined)
  if (id && !url.searchParams.has('invoice')) url.searchParams.set('invoice', id)
  return `${url.pathname}${url.search}`
}
