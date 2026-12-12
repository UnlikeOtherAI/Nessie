import { Skeleton } from '../components/primitives/Skeleton'
import type { OrganisationInvoices, OrganisationInvoice } from '../facades/billing/organisation-types'
import { downloadBillingInvoiceDocument } from '../facades/billing/document-download'
import { useBillingInvoiceReads } from '../facades/billing/document-reads'
import { formatCreditCount } from '../facades/billing/credit-display'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'


import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { useTeamContentContext } from '../providers/useTeamContentContext'

const currentMonth = () => new Date().toISOString().slice(0, 7)

export const BillingInvoicesPage = () => {
  const { t, i18n } = useTranslation('billing')
  const { token } = useAuthSession()
  const teamContext = useTeamContentContext()
  const [month, setMonth] = useState(currentMonth)
  const [cursor, setCursor] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const { capability, scopeKey, canRead, list, detail, billingMode } = useBillingInvoiceReads(month, cursor, selectedId)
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
      const href = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = href
      anchor.download = `invoice-${invoice.invoice_id.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(href), 30_000)
    } catch {
      if (!context.signal.aborted && currentView.current === requestedView) setDownloadError(true)
    } finally {
      if (!context.signal.aborted && currentView.current === requestedView) setDownloading(false)
    }
  }

  const invoice = selectedId ? detail.data : null
  const historyPending = !selectedId && list.error instanceof ApiClientError
    && list.error.code === 'BILLING_ADDON_HISTORY_RECONCILIATION_REQUIRED'
  return <section className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={t('invoices.title')} />
    <PageBody>
        {billingMode && <p className="text-sm font-semibold">{t(`overview.${billingMode}`)}</p>}
        <p className="text-sm text-[color:var(--tx2)]">{t('invoices.intro')}</p>
        {capability.isLoading && <Skeleton label={t('invoices.loading')} variant={selectedId ? 'detail' : 'list'} />}
        {capability.isError && <div role="alert">
          <p>{t('invoices.unavailable')}</p>
          <button className="min-h-11 text-[color:var(--lnk)]" type="button"
            onClick={() => { void capability.refetch() }}>{t('cycles.retry')}</button>
        </div>}
        {capability.isSuccess && !canRead && <p role="alert">{t('invoices.managerOnly')}</p>}
        {canRead && <label className="grid w-fit gap-2 text-sm font-semibold">
          {t('invoices.month')}
          <input className="admin-input min-h-11" type="month" value={month}
            onChange={(event) => setMonth(event.target.value)} />
        </label>}
        {canRead && selectedId && <button className="w-fit min-h-11 text-sm font-semibold text-[color:var(--lnk)] hover:underline"
          onClick={() => setSelectedId(null)} type="button">{t('invoices.all')}</button>}
        {canRead && (selectedId ? detail.isLoading : list.isLoading) && (
          <Skeleton label={t('invoices.loading')} variant={selectedId ? 'detail' : 'list'} />
        )}
        {canRead && (selectedId ? detail.isError : list.isError) && <div role={historyPending ? 'status' : 'alert'}>
          <p>{t(historyPending ? 'invoices.pendingReconciliation' : 'invoices.unavailable')}</p>
          <button className="min-h-11 text-[color:var(--lnk)]" type="button"
            onClick={() => { void (selectedId ? detail.refetch() : list.refetch()) }}>
            {t(historyPending ? 'invoices.refreshHistory' : 'cycles.retry')}
          </button>
        </div>}
        {canRead && !selectedId && list.isSuccess && list.data.invoices.length === 0 && invoices.length === 0 &&
          <p>{t('invoices.empty')}</p>}
        {canRead && !selectedId && list.data && <ul className="divide-y divide-[color:var(--bd)] border-y border-[color:var(--bd)]">
          {invoices.map((item) => <li className="flex flex-wrap items-center justify-between gap-3 py-4" key={item.invoice_id}>
            <div>
              <p className="font-semibold">{t(`invoices.kind.${item.kind}`)} · {item.number ?? t('invoices.pendingDocument')}</p>
              <p className="text-sm text-[color:var(--tx2)]">{item.charged_at.slice(0, 10)} · {t(`invoices.status.${item.status}`)}</p>
              {item.kind === 'credit_note'
                ? item.totals.customer_credit_due && <p className="text-sm">{t('invoices.creditDue', {
                  amount: item.totals.customer_credit_due.display,
                })}</p>
                : <p className="text-sm">{t('invoices.paidThisMonth', { amount: item.payments_in_charge_month.display })}</p>}
            </div>
            <button className="admin-button admin-button-secondary admin-button-compact" type="button"
              onClick={() => setSelectedId(item.invoice_id)}>{t(item.kind === 'credit_note'
                ? 'invoices.viewCreditNote' : 'invoices.viewDetail')}</button>
          </li>) }
        </ul>}
        {canRead && !selectedId && list.data?.next_cursor && <button
          className="admin-button admin-button-secondary w-fit" disabled={list.isFetching}
          onClick={() => setCursor(list.data?.next_cursor ?? null)} type="button">
          {t('invoices.loadOlder')}
        </button>}
        {canRead && invoice && <div className="grid gap-6">
          <div>
            <h2 className="text-xl font-semibold">{t(`invoices.kind.${invoice.kind}`)} · {invoice.number ?? t('invoices.pendingDocument')}</h2>
            <p className="text-sm text-[color:var(--tx2)]">{t(`invoices.status.${invoice.status}`)} · {invoice.charged_at.slice(0, 10)}</p>
            {invoice.kind === 'credit_note' ? <>
              <p className="mt-2">{t('invoices.creditNoteAmount', { amount: invoice.totals.gross_total.display })}</p>
              {invoice.totals.customer_credit_due && <p>{t('invoices.creditDue', {
                amount: invoice.totals.customer_credit_due.display,
              })}</p>}
            </> : <>
              <p className="mt-2">{t('invoices.paidThisMonth', { amount: invoice.payments_in_charge_month.display })}</p>
              <p>{t('invoices.gross', { amount: invoice.totals.gross_total.display })}</p>
            </>}
            <p>{t('invoices.tax', { amount: invoice.totals.tax?.display ?? t('invoices.unconfirmed') })}</p>
            {invoice.kind !== 'credit_note' && <>
              <p>{t('invoices.totalPaid', { amount: invoice.totals.total_paid.display })}</p>
              {BigInt(invoice.totals.refunded_amount.amount_minor) > 0n &&
                <p>{t('invoices.refunded', { amount: invoice.totals.refunded_amount.display })}</p>}
              <p>{t('invoices.outstanding', { amount: invoice.totals.outstanding.display })}</p>
            </>}
          </div>
          <section><h3 className="font-semibold">{t('invoices.charges')}</h3>
            {invoice.charges.map((charge) => <div className="border-b border-[color:var(--bd)] py-3 text-sm" key={charge.line_id}>
              <p>{charge.label} · {charge.amount.display}</p>
              {charge.credits_purchased !== null && <p className="text-[color:var(--tx2)]">{t('invoices.creditsPurchased', {
                amount: formatCreditCount(charge.credits_purchased, i18n.resolvedLanguage ?? i18n.language),
              })}</p>}
            </div>)}
          </section>
          {invoice.document && invoice.document_available ? <button
            className="admin-button admin-button-secondary w-fit" disabled={downloading}
            onClick={() => { void download(invoice) }} type="button">
            {downloading ? t('cycles.downloading') : t(invoice.kind === 'credit_note'
              ? 'invoices.downloadCreditNote' : 'invoices.download')}
          </button> : <p>{t('invoices.pendingDocument')}</p>}
          {downloadError && <p role="alert" className="text-[color:var(--error)]">{t('cycles.downloadError')}</p>}
        </div>}
    </PageBody>
  </section>
}
