import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { BillingAccessQuery } from '../../../facades/billing/access'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { AlertMessage } from '../../shared/AlertMessage'
import { isAppStoreApp } from '../../../lib/app-store-app'
import {
  billingAccessDismissalKey, billingAccessView, billingAttentionCoveredBy, type BillingAccessReminder,
  type BillingAccessView,
} from '../../../facades/billing/access-view'

const DISMISSED_KEY = 'nessie.billing.access.dismissed'
const readDismissed = (): string | null => {
  try { return window.localStorage.getItem(DISMISSED_KEY) } catch { return null }
}
const writeDismissed = (value: string | null): void => {
  try {
    if (value === null) window.localStorage.removeItem(DISMISSED_KEY)
    else window.localStorage.setItem(DISMISSED_KEY, value)
  } catch { /* A reminder that cannot be remembered as dismissed simply returns. */ }
}

const useAccessCopy = (accessDeadline: string | null, view: BillingAccessView) => {
  const { t, i18n } = useTranslation('billing')
  // The viewer's own zone, named: a deadline read by a spread-out team is otherwise ambiguous.
  const deadline = accessDeadline ? new Intl.DateTimeFormat(i18n.language, {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  }).format(new Date(accessDeadline)) : ''
  // An App Store app takes no payments. Its manager reads where payment happens instead of an
  // instruction the app cannot carry out, and the button shows the plan.
  const appStore = view.action !== null && isAppStoreApp()
  return {
    t,
    title: t(`access.${view.title}`, { deadline }),
    body: appStore ? [t('access.appStore'), view.kind === 'paused' ? t('access.workSaved') : ''].filter(Boolean).join(' ')
      : [t(`access.${view.body}`, { deadline }), view.extra ? t(`access.${view.extra}`) : ''].filter(Boolean).join(' '),
    action: view.action === null ? null : t(`access.${appStore ? 'viewBilling' : view.action}`),
  }
}

export const BillingAccessAlert = ({ view, deadline, onDismiss, onOpenBilling }: {
  view: BillingAccessView
  deadline: string | null
  onDismiss?: () => void
  onOpenBilling?: () => void
}) => {
  const openRoute = useOpenRoute()
  const copy = useAccessCopy(deadline, view)
  const showBilling = copy.action && view.kind !== 'paused'
  return <div data-testid="billing-access-notice" role="status">
    <AlertMessage title={copy.title} description={copy.body} unread actions={showBilling || onDismiss ? <>
      {showBilling ? <button type="button" className="admin-button admin-button-primary"
        onClick={() => { onOpenBilling?.(); void openRoute('/admin/billing') }}>{copy.action}</button> : null}
      {onDismiss ? <button type="button" className="admin-button admin-button-secondary"
        onClick={onDismiss}>{copy.t('access.dismiss')}</button> : null}
    </> : undefined} />
  </div>
}

/** One active reminder shared by the Alerts page, the bell and the shell's Alerts entry points. */
export const useBillingAccessReminder = (query: BillingAccessQuery): BillingAccessReminder | undefined => {
  const [dismissed, setDismissed] = useState(readDismissed)
  const state = query.required ? query.data : undefined
  const view = useMemo(() => state ? billingAccessView(state) : null, [state])
  const key = state && view ? billingAccessDismissalKey(state, view.kind, new Date()) : null
  useEffect(() => {
    // The stored dismissal belongs to the news it dismissed and goes when that news does.
    if (!state || dismissed === null || dismissed === key) return
    writeDismissed(null)
    setDismissed(null)
  }, [state, dismissed, key])
  const dismiss = useCallback(() => { writeDismissed(key); setDismissed(key) }, [key])
  return useMemo(() => {
    if (!state || !view || view.kind === 'paused' || (view.dismissible && dismissed === key)) return undefined
    const coveredAttention = billingAttentionCoveredBy(state, view)
    // The App Store copy describes where to pay and does not include the extra credits sentence.
    if (view.kind !== 'credits' && view.action && isAppStoreApp() && view.extra) {
      return { view, deadline: state.access.deadline, coveredAttention: coveredAttention.filter(
        (kind) => kind !== 'credits_exhausted',
      ), dismiss }
    }
    return { view, deadline: state.access.deadline, coveredAttention, dismiss }
  }, [dismiss, dismissed, key, state, view])
}

/** Held access keeps its explanation on Credits and billing, the recovery destination. */
export const BillingAccessNotice = ({ query, bannerTarget }: {
  query: BillingAccessQuery; bannerTarget?: HTMLElement | null
}) => {
  const view = query.held && query.data ? billingAccessView(query.data) : null
  if (!view) return null
  const banner = <div className="border-b border-[color:var(--sep)] bg-[color:var(--main)] px-3 py-2">
    <BillingAccessAlert view={view} deadline={query.data?.access.deadline ?? null} />
  </div>
  return bannerTarget ? createPortal(banner, bannerTarget) : banner
}

/** What replaces every page except billing once access is held: the reason, and the way back in. */
export const BillingAccessHold = ({ query, onLogout }: { query: BillingAccessQuery; onLogout: () => void }) => {
  const view = query.data ? billingAccessView(query.data) : null
  return view ? <AccessHold query={query} view={view} onLogout={onLogout} /> : null
}

const AccessHold = ({ query, view, onLogout }: {
  query: BillingAccessQuery; view: BillingAccessView; onLogout: () => void
}) => {
  const openRoute = useOpenRoute()
  const copy = useAccessCopy(query.data?.access.deadline ?? null, view)
  return <section className="flex h-full min-h-0 w-full flex-1 items-center justify-center overflow-y-auto p-[var(--page-gutter)]"
    data-testid="billing-access-hold" aria-labelledby="billing-access-hold-title">
    <div className="grid max-w-md justify-items-center gap-4 text-center">
      <h1 className="text-xl font-semibold text-[color:var(--tx)]" id="billing-access-hold-title">{copy.title}</h1>
      <p className="text-[color:var(--tx2)]">{copy.body}</p>
      <div className="flex flex-wrap justify-center gap-2">
        {copy.action ? <button type="button" className="admin-button admin-button-primary"
          onClick={() => openRoute('/admin/billing')}>{copy.action}</button>
          // A member's only move is to ask an admin, then look again.
          : <button type="button" className="admin-button admin-button-primary" disabled={query.isFetching}
            onClick={() => { void query.refetch() }}>{copy.t('access.retry')}</button>}
        <button type="button" className="admin-button admin-button-secondary" onClick={onLogout}>
          {copy.t('access.signOut')}
        </button>
      </div>
    </div>
  </section>
}
