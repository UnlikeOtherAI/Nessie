import type { OrganisationInvoices, OrganisationInvoice } from './organisation-types'
import { downloadBillingInvoiceDocument } from './document-download'
import { useBillingInvoiceReads } from './document-reads'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { saveDownloadBlob } from '../../lib/uploads'

const currentMonth = () => new Date().toISOString().slice(0, 7)

export const useBillingInvoices = () => {
  const { t, i18n } = useTranslation('billing')
  const { token } = useAuthSession()
  const teamContext = useTeamContentContext()
  const [month, setMonth] = useState(currentMonth)
  const [cursor, setCursor] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const { capability, scopeKey, canRead, list, detail, billingMode, introduced, statedMode } =
    useBillingInvoiceReads(month, cursor, selectedId)
  const [pages, setPages] = useState<{
    key: string; invoices: OrganisationInvoices['invoices']
  }>({ key: '', invoices: [] })
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState(false)
  const key = `${scopeKey}:${month}`
  const viewKey = `${key}:${selectedId ?? ''}`
  const currentView = useRef(viewKey)
  currentView.current = viewKey
  const invoices = pages.key === key ? pages.invoices : []

  useEffect(() => {
    setCursor(null)
    setSelectedId(null)
    setPages({ key, invoices: [] })
  }, [key])
  useEffect(() => {
    setDownloading(false)
    setDownloadError(false)
  }, [viewKey])
  useEffect(() => {
    if (!list.data || selectedId) return
    const page = list.data
    setPages((prior) => {
      const previous = cursor === null || prior.key !== key ? [] : prior.invoices
      const existing = new Set(page.invoices.map((item) => item.invoice_id))
      return { key, invoices: [...previous.filter((item) => !existing.has(item.invoice_id)),
        ...page.invoices] }
    })
  }, [cursor, key, list.data, selectedId])

  const download = async (invoice: OrganisationInvoice) => {
    if (!token || !invoice.document || downloading) return
    const context = teamContext
    const requestedView = viewKey
    setDownloading(true)
    setDownloadError(false)
    try {
      const blob = await downloadBillingInvoiceDocument(
        invoice.invoice_id, invoice.document.document_id, { token, context, billingMode },
      )
      if (currentView.current !== requestedView) return
      await saveDownloadBlob(blob, `invoice-${invoice.invoice_id.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`, context)
    } catch {
      if (!context.signal.aborted && currentView.current === requestedView) setDownloadError(true)
    } finally {
      if (!context.signal.aborted && currentView.current === requestedView) setDownloading(false)
    }
  }

  const invoice = selectedId ? detail.data : null
  const historyPending = !selectedId && list.error instanceof ApiClientError
    && list.error.code === 'BILLING_ADDON_HISTORY_RECONCILIATION_REQUIRED'
  return { t, i18n, month, setMonth, setCursor, selectedId, setSelectedId, capability, canRead,
    list, detail, introduced, statedMode,
    invoices, downloading, downloadError, download, invoice, historyPending }
}
