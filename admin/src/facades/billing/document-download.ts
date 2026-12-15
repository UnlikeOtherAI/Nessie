import { getBaseUrl } from '../../lib/api-client'
import { assertCurrentTeamContent, type TeamContentContext } from '../../lib/team-content-context'

type DownloadSession = { token: string; context: TeamContentContext; billingMode?: 'live' | 'sandbox' }
const readDocument = async (path: string, body: Record<string, string>,
  types: readonly string[], { token, context }: DownloadSession): Promise<Blob> => {
  assertCurrentTeamContent(context)
  const response = await fetch(`${getBaseUrl()}${path}`, {
    method: 'POST', body: JSON.stringify(body), signal: context.signal,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  })
  assertCurrentTeamContent(context)
  const type = response.headers.get('content-type')?.split(';')[0]?.trim()
  if (!response.ok || !type || !types.includes(type)) throw new Error('Billing document unavailable')
  const blob = await response.blob()
  assertCurrentTeamContent(context)
  return blob
}
export const downloadBillingCycleDocument = (cycleId: string, documentId: string, session: DownloadSession) =>
  readDocument('/api/v1/billing-platform/billing/cycles/download', { cycle_id: cycleId, document_id: documentId, ...(session.billingMode ? { billing_mode: session.billingMode } : {}) },
    ['application/pdf', 'text/csv'], session)
export const downloadBillingInvoiceDocument = (invoiceId: string, documentId: string, session: DownloadSession) =>
  readDocument('/api/v1/billing-platform/billing/invoices/download', { invoice_id: invoiceId, document_id: documentId },
    ['application/pdf'], session)
