import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { BillingCycleDetailV2, BillingCyclesListV2 } from '@unlikeotherai/billing-statement-protocol'

import { PageBody } from '../components/shared/PageBody'
import { billingApiUrl, useBillingLocale } from '../facades/billing/presentation'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { getBaseUrl } from '../lib/api-client'
import { mergeBillingCyclePage } from '../lib/billing-cycle-pagination'
import { assertCurrentTeamContent } from '../lib/team-content-context'
import { useApiClient } from '../providers/ApiClientProvider'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { useTeamContentContext } from '../providers/useTeamContentContext'
import { useUoaBillingCapability } from '../facades/billing/hooks'
import { billingKeys } from '../facades/billing/keys'

const stateKeys = {
  open_preview: 'openPreview',
  pending_reconciliation: 'pendingReconciliation',
  finalized: 'finalized',
  adjusted: 'adjusted',
  voided: 'voided',
} as const

export const BillingCyclesPage = () => {
  const { t, i18n } = useTranslation('billing')
  const utcDate = (value: string) => new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(value))
  const locale = useBillingLocale()
  const api = useApiClient()
  const { token } = useAuthSession()
  const teamContext = useTeamContentContext()
  const capability = useUoaBillingCapability()
  const scope = capability.data?.scope
  const scopeKey = JSON.stringify({ scope: scope ?? null, locale })
  const canRead = capability.data?.canManageBilling === true
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [pagedCycles, setPagedCycles] = useState<{ scopeKey: string; cycles: BillingCyclesListV2['cycles'] }>({ scopeKey, cycles: [] })
  const olderCycles = pagedCycles.scopeKey === scopeKey ? pagedCycles.cycles : []
  const [downloadError, setDownloadError] = useState(false)
  const [pendingDocument, setPendingDocument] = useState<string | null>(null)
  const list = useQuery<BillingCyclesListV2>({
    enabled: canRead,
    queryKey: billingKeys.cycles(scopeKey, cursor),
    queryFn: () => api.get(billingApiUrl(`/api/billing/cycles${cursor ? `?${new URLSearchParams({ cursor })}` : ''}`, locale)),
    retry: false,
    staleTime: 0,
  })
  const detail = useQuery<BillingCycleDetailV2>({
    enabled: canRead && selectedId !== null,
    queryKey: billingKeys.cycle(scopeKey, selectedId),
    queryFn: () => api.get(billingApiUrl(`/api/billing/cycles/detail?${new URLSearchParams({ cycle_id: selectedId ?? '' })}`, locale)),
    retry: false,
    staleTime: 0,
  })

  useEffect(() => {
    if (!list.data || selectedId) return
    const page = list.data
    setPagedCycles((prior) => {
      const existing = prior.scopeKey === scopeKey ? prior.cycles : []
      return { scopeKey, cycles: mergeBillingCyclePage(existing, page.cycles, cursor === null) }
    })
  }, [cursor, list.data, scopeKey, selectedId])

  useEffect(() => {
    setCursor(null)
    setPagedCycles({ scopeKey, cycles: [] })
    setSelectedId(null)
    setPendingDocument(null)
    setDownloadError(false)
  }, [scopeKey])

  const download = async (document: BillingCycleDetailV2['documents'][number]) => {
    if (!token || !selectedId || pendingDocument || !document.download_action) return
    const context = teamContext
    setPendingDocument(document.document_id)
    setDownloadError(false)
    try {
      assertCurrentTeamContent(context)
      const response = await fetch(`${getBaseUrl()}/api/billing/cycles/download`, {
        body: JSON.stringify({ cycle_id: selectedId, document_id: document.document_id }),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        method: 'POST',
        signal: context.signal,
      })
      assertCurrentTeamContent(context)
      const contentType = response.headers.get('content-type')?.split(';')[0]?.trim()
      if (!response.ok || (contentType !== 'application/pdf' && contentType !== 'text/csv')) {
        throw new Error('Billing document unavailable')
      }
      const blob = await response.blob()
      assertCurrentTeamContent(context)
      const href = URL.createObjectURL(blob)
      const anchor = window.document.createElement('a')
      anchor.href = href
      anchor.download = `billing-${detail.data?.period.month ?? 'cycle'}-${document.kind}.${document.format}`
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(href), 30_000)
    } catch {
      if (!context.signal.aborted) setDownloadError(true)
    } finally {
      if (!context.signal.aborted) setPendingDocument(null)
    }
  }

  const cycle = selectedId ? detail.data : null
  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader eyebrow={t('title')} title={t('cycles.title')} />
      <PageBody>
          <p className="text-sm text-[color:var(--tx2)]">{t('cycles.intro')}</p>
          {canRead && <Link className="w-fit text-sm font-semibold text-[color:var(--lnk)] hover:underline"
            to="/admin/billing/invoices">{t('invoices.view')}</Link>}
          {capability.isLoading ? <p role="status">{t('cycles.loading')}</p> : null}
          {!capability.isLoading && !canRead ? <p role="alert">{t('cycles.managerOnly')}</p> : null}
          {canRead && selectedId && (
            <button className="w-fit min-h-11 text-sm font-semibold text-[color:var(--lnk)] hover:underline"
              onClick={() => setSelectedId(null)} type="button">{t('cycles.allCycles')}</button>
          )}
          {canRead && (selectedId ? detail.isLoading : list.isLoading) ? (
            <p role="status">{t('cycles.loading')}</p>
          ) : null}
          {canRead && (selectedId ? detail.isError : list.isError) ? (
            <div role="alert">
              <p>{t('cycles.unavailable')}</p>
              <button className="mt-2 min-h-11 text-[color:var(--lnk)] hover:underline"
                onClick={() => { void (selectedId ? detail.refetch() : list.refetch()) }}
                type="button">{t('cycles.retry')}</button>
            </div>
          ) : null}
          {canRead && !selectedId && !list.isLoading && olderCycles.length === 0 ? (
            <p>{t('cycles.empty')}</p>
          ) : null}
          {canRead && !selectedId && list.data ? (
            <ul className="divide-y divide-[color:var(--bd)] border-y border-[color:var(--bd)]">
              {olderCycles.map((item) => (
                <li className="flex flex-wrap items-center justify-between gap-3 py-4" key={item.cycle_id}>
                  <div>
                    <p className="font-semibold">{item.period.month} · {t(`cycles.${item.scope.cycle_scope}`)}</p>
                    <p className="text-sm text-[color:var(--tx2)]">{t(`cycles.${stateKeys[item.state]}`)}{item.state !== 'voided' && ` · ${item.totals.map((total) => total.total_due.display).join(' · ')}`}</p>
                  </div>
                  <button className="admin-button admin-button-secondary admin-button-compact"
                    onClick={() => setSelectedId(item.cycle_id)} type="button">{t('cycles.viewCycle')}</button>
                </li>
              ))}
            </ul>
          ) : null}
          {canRead && !selectedId && list.data?.next_cursor && (
            <button className="admin-button admin-button-secondary w-fit"
              disabled={list.isFetching} onClick={() => setCursor(list.data.next_cursor)} type="button">
              {t('cycles.loadOlder')}
            </button>
          )}
          {canRead && cycle ? (
            <div className="grid gap-7">
              <div className="border-b border-[color:var(--bd)] pb-5">
                <h2 className="text-xl font-semibold">{cycle.period.month} · {t(`cycles.${stateKeys[cycle.state]}`)}</h2>
                {cycle.state === 'voided' && <p className="mt-1 text-sm text-[color:var(--tx2)]">{t('cycles.voidedNoDue')}</p>}
                <p className="mt-1 text-sm text-[color:var(--tx2)]">{t(`cycles.${cycle.scope.cycle_scope}`)} · {utcDate(cycle.period.starts_at)} — {utcDate(cycle.period.ends_at)} UTC</p>
                {cycle.state !== 'voided' && cycle.totals.map((total) => (
                  <p className="mt-3 text-sm" key={total.currency}>{t('cycles.totals', {
                    subscription: total.subscription.display, usage: total.usage_charge.display,
                    credits: total.credits_applied.display, due: total.total_due.display,
                    paid: total.total_paid.display, outstanding: total.outstanding.display,
                  })}</p>
                ))}
                {cycle.totals.map((total) => total.customer_credit_due
                  ? <p className="mt-2 text-sm font-semibold" key={`${total.currency}-credit-due`}>
                    {t('cycles.customerCreditDue', { amount: total.customer_credit_due.display })}
                  </p> : null)}
              </div>
              {cycle.subscription_lines.length > 0 && (
                <section>
                  <h3 className="font-semibold">{t(cycle.state === 'voided' ? 'cycles.historicalSubscription' : 'cycles.subscription')}</h3>
                  {cycle.subscription_lines.map((line) => (
                    <div className="border-b border-[color:var(--bd)] py-3 text-sm" key={line.id}>
                      <p className="font-semibold">{line.label} · {line.customer_charge.display}</p>
                      <p className="text-[color:var(--tx2)]">{line.charge_basis === 'per_seat'
                        ? t('cycles.seatTerms', { price: line.unit_price.display, quantity: line.quantity,
                          policy: t(line.seat_policy === 'fixed' ? 'cycles.fixedSeats' : 'cycles.automaticSeats'),
                          timing: t(line.seat_timing === 'prorated' ? 'cycles.prorated' : 'cycles.fullMonth') })
                        : t('cycles.flatTerms', { price: line.unit_price.display })}</p>
                      {line.intervals.map((interval) => <p className="text-[color:var(--tx2)]" key={interval.starts_at}>{t('cycles.interval', { quantity: interval.quantity, start: utcDate(interval.starts_at), end: utcDate(interval.ends_at) })} UTC</p>)}
                    </div>
                  ))}
                </section>
              )}
              {cycle.usage_lines.length > 0 && (
                <section>
                  <h3 className="font-semibold">{t(cycle.state === 'voided' ? 'cycles.historicalUsageCharges' : 'cycles.usageCharges')}</h3>
                  {cycle.usage_lines.map((line) => (
                    <div className="border-b border-[color:var(--bd)] py-3 text-sm" key={line.id}>
                      <p className="font-semibold">{line.label} · {line.customer_charge?.display ?? t('cycles.chargeUnconfirmed')}</p>
                      <p className="text-[color:var(--tx2)]">{t(cycle.state === 'voided' ? 'cycles.historicalCredits' : 'cycles.credits', { amount: line.credits_consumed ?? t('cycles.pending') })}</p>
                    </div>
                  ))}
                </section>
              )}
              <p className="text-sm">{t(cycle.state === 'voided' ? 'cycles.historicalCredits' : 'cycles.credits', { amount: cycle.credits.consumed ?? t('cycles.pending') })}
                {cycle.credits.opening_balance !== null && ` · ${t('cycles.openingBalance', { amount: cycle.credits.opening_balance })}`}
                {cycle.credits.closing_balance !== null && ` · ${t('cycles.closingBalance', { amount: cycle.credits.closing_balance })}`}
              </p>
              {(cycle.documents.length > 0 || cycle.state !== 'voided') && <section>
                <h3 className="font-semibold">{t('cycles.documents')}</h3>
                {cycle.documents.length === 0 && <p className="mt-2 text-sm text-[color:var(--tx2)]">{t('cycles.noDocuments')}</p>}
                {cycle.documents.map((item) => (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[color:var(--bd)] py-3 text-sm" key={item.document_id}>
                    <span>{t(`cycles.${item.kind}`)}{item.number ? ` · ${item.number}` : ''}</span>
                    {item.state === 'available' && item.download_action ? (
                      <button className="admin-button admin-button-secondary admin-button-compact"
                        disabled={pendingDocument !== null} onClick={() => { void download(item) }} type="button">
                        {pendingDocument === item.document_id ? t('cycles.downloading') : t('cycles.download', { format: item.format.toUpperCase() })}
                      </button>
                    ) : <span className="text-[color:var(--tx2)]">{t('cycles.pending')}</span>}
                  </div>
                ))}
                {downloadError && <p className="mt-2 text-[color:var(--error)]" role="alert">{t('cycles.downloadError')}</p>}
              </section>}
              {cycle.adjustments.length > 0 && <p className="text-sm">{t('cycles.adjustments')}: {cycle.adjustments.map((item) => item.customer_amount.display).join(' · ')}</p>}
            </div>
          ) : null}
      </PageBody>
    </section>
  )
}
