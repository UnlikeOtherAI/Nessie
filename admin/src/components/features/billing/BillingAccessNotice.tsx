import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { BillingAccessQuery } from '../../../facades/billing/access'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Dialog } from '../../shared/Dialog'
import { Notice } from '../../primitives/Notice'
import { isAppStoreApp } from '../../../lib/app-store-app'
import { BillingSupportLink } from './BillingSupportLink'

/** One shell notice below the screen bar, with an initial dialog per access state and login. */
export const BillingAccessNotice = ({ query, onLogout, bannerTarget }: {
  query: BillingAccessQuery; onLogout: () => void; bannerTarget?: HTMLElement | null
}) => {
  const { t, i18n } = useTranslation('billing')
  const openRoute = useOpenRoute()
  const [dismissed, setDismissed] = useState<string | null>(null)
  if (!query.required) return null
  const state = query.isError ? undefined : query.data
  const manager = state?.can_manage_billing === true
  const attention = query.isError || state && (manager && state.access.status === 'transition'
    || state.access.status === 'renewal_grace' || !state.access.allowed || !state.consumables.available)
  if (!attention) return null
  const noticeKey = JSON.stringify([state?.access, state?.consumables, state?.manager_reason, manager, query.isError])
  const message = !state ? 'unavailable' : !manager
    ? !state.access.allowed ? 'member' : state.access.status === 'renewal_grace' ? 'memberGrace' : 'memberUsage'
    : state.manager_reason === 'card_expired' ? 'expired'
      : state.manager_reason === 'payment_action_required' ? 'actionRequired'
        : state.manager_reason === 'transition_ended' ? 'transitionEnded'
          : state.access.status === 'renewal_grace' ? 'renewal'
            : !state.access.allowed ? 'held' : state.access.status === 'transition' ? 'transition' : 'credits'
  const title = !state ? 'unavailableTitle' : !manager ? 'memberTitle' : !state.access.allowed ? 'heldTitle'
    : state.access.status === 'transition' ? 'transitionTitle' : state.access.status === 'renewal_grace' ? 'renewalTitle' : 'creditsTitle'
  const deadline = state?.access.allowed && state.access.deadline
    ? new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(state.access.deadline)) : null
  const deadlineKey = !manager ? 'memberDeadline' : state?.access.status === 'transition' ? 'transitionDeadline' : 'deadline'
  const content = (details: boolean) => <div className="grid gap-3">
    {!details && <strong>{t(`access.${title}`)}</strong>}
    {(details || !manager) && <p>{t(`access.${message}`)}</p>}
    {details && manager && state?.manager_reason === 'setup_required' && <p>{t('access.setupRequired')}</p>}
    {deadline && <p>{t(`access.${deadlineKey}`, { deadline })}</p>}
    {details && manager && state?.access.allowed && !state.consumables.available && message !== 'credits' && <p>{t('access.credits')}</p>}
    <div className="flex flex-wrap gap-2">
      {manager && (isAppStoreApp() ? <BillingSupportLink /> : <button type="button" className="admin-button admin-button-primary"
        onClick={() => { setDismissed(noticeKey); openRoute('/admin/billing') }}>{t('access.review')}</button>)}
      <button type="button" className="admin-button" disabled={query.isFetching}
        onClick={() => { void query.refetch() }}>{t('access.retry')}</button>
      {query.blocked && <button type="button" className="admin-button" onClick={onLogout}>{t('access.signOut')}</button>}
    </div>
  </div>
  const banner = dismissed === noticeKey ? <Notice tone="warning" role="status">{content(false)}</Notice> : null
  return <>
    {bannerTarget ? createPortal(banner, bannerTarget) : banner}
    <Dialog open={dismissed !== noticeKey} onClose={() => setDismissed(noticeKey)} title={t(`access.${title}`)}>
      {content(true)}
    </Dialog>
  </>
}
