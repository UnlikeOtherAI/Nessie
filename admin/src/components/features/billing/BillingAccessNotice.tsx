import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BillingAccessQuery } from '../../../facades/billing/access'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Dialog } from '../../shared/Dialog'
import { Notice } from '../../primitives/Notice'

/** One shell notice below the screen bar, with an initial dialog per access state and login. */
export const BillingAccessNotice = ({ query, onLogout }: { query: BillingAccessQuery; onLogout: () => void }) => {
  const { t, i18n } = useTranslation('billing')
  const openRoute = useOpenRoute()
  const [dismissed, setDismissed] = useState<string | null>(null)
  if (!query.required) return null
  const state = query.isError ? undefined : query.data
  const attention = query.isError || state && (state.access.status === 'transition'
    || state.access.status === 'renewal_grace' || !state.access.allowed || !state.consumables.available)
  if (!attention) return null
  const manager = state?.can_manage_billing === true
  const noticeKey = JSON.stringify([state?.access, state?.consumables, state?.manager_reason, manager, query.isError])
  const message = !state ? 'unavailable' : !manager ? 'member'
    : state.manager_reason === 'card_expired' ? 'expired'
      : state.access.status === 'renewal_grace' ? 'renewal'
        : !state.access.allowed ? 'held'
          : state.access.status === 'transition' ? 'transition' : 'credits'
  const deadline = state?.access.deadline
    ? new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(state.access.deadline)) : null
  const content = <div className="grid gap-3">
    <p>{t(`access.${message}`)}</p>
    {deadline && <p>{t('access.deadline', { deadline })}</p>}
    {manager && state && !state.consumables.available && message !== 'credits' && <p>{t('access.credits')}</p>}
    <div className="flex flex-wrap gap-2">
      {manager && <button type="button" className="admin-button admin-button-primary"
        onClick={() => { setDismissed(noticeKey); openRoute('/admin/billing') }}>{t('access.review')}</button>}
      <button type="button" className="admin-button" disabled={query.isFetching}
        onClick={() => { void query.refetch() }}>{t('access.retry')}</button>
      {query.blocked && <button type="button" className="admin-button" onClick={onLogout}>{t('access.signOut')}</button>}
    </div>
  </div>
  return <>
    {dismissed === noticeKey && <Notice tone="warning" role="status">{content}</Notice>}
    <Dialog open={dismissed !== noticeKey} onClose={() => setDismissed(noticeKey)} title={t('access.title')}>
      {content}
    </Dialog>
  </>
}
