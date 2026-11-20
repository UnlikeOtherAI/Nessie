import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { BillingAccessQuery } from '../../../facades/billing/access'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Notice } from '../../primitives/Notice'
import { isAppStoreApp } from '../../../lib/app-store-app'
import { billingAccessDismissalKey, billingAccessView, type BillingAccessView } from './billing-access-view'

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

const useAccessCopy = (query: BillingAccessQuery, view: BillingAccessView) => {
  const { t, i18n } = useTranslation('billing')
  // The viewer's own zone, named: a deadline read by a spread-out team is otherwise ambiguous.
  const deadline = query.data?.access.deadline ? new Intl.DateTimeFormat(i18n.language, {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  }).format(new Date(query.data.access.deadline)) : ''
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

const AccessBanner = ({ query, view, inNavigationMenu, onBilling, onDismiss }: {
  query: BillingAccessQuery; view: BillingAccessView; inNavigationMenu: boolean
  onBilling: boolean; onDismiss: () => void
}) => {
  const openRoute = useOpenRoute()
  const copy = useAccessCopy(query, view)
  return <Notice tone={view.tone} role="status" data-testid="billing-access-notice"
    className={inNavigationMenu && view.kind === 'trial' ? 'billing-trial-menu-notice' : undefined}>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <p className="min-w-0 flex-1 basis-80"><strong className="block">{copy.title}</strong>{copy.body}</p>
      <div className="flex shrink-0 items-center gap-2">
        {copy.action && !onBilling && <button type="button" className="admin-button admin-button-primary"
          onClick={() => openRoute('/admin/billing')}>{copy.action}</button>}
        {view.dismissible && <button type="button" className="admin-button admin-button-secondary"
          onClick={onDismiss}>{copy.t('access.dismiss')}</button>}
      </div>
    </div>
  </Notice>
}

/** The shell's one billing reminder, below the screen bar. It never interrupts and never blocks. */
export const BillingAccessNotice = ({ query, bannerTarget, inNavigationMenu, onBilling }: {
  query: BillingAccessQuery; bannerTarget?: HTMLElement | null; inNavigationMenu: boolean; onBilling: boolean
}) => {
  const [dismissed, setDismissed] = useState(readDismissed)
  const state = query.required ? query.data : undefined
  const view = state ? billingAccessView(state) : null
  const key = state && view ? billingAccessDismissalKey(state, view.kind, new Date()) : null
  useEffect(() => {
    // The stored dismissal belongs to the news it dismissed and goes when that news does.
    if (!state || dismissed === null || dismissed === key) return
    writeDismissed(null)
    setDismissed(null)
  }, [state, dismissed, key])
  // The page itself carries a hold, except on the billing page, which keeps its own content.
  if (!view || (view.kind === 'paused' && !onBilling) || (view.dismissible && dismissed === key)) return null
  const banner = <AccessBanner query={query} view={view} inNavigationMenu={inNavigationMenu} onBilling={onBilling}
    onDismiss={() => { writeDismissed(key); setDismissed(key) }} />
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
  const copy = useAccessCopy(query, view)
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
