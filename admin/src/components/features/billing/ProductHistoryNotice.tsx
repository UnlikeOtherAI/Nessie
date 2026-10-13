import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useProductAccess } from '../../../facades/billing/product-access'
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import { Notice } from '../../primitives/Notice'

/** Persistent context where people read chat; ordinary members receive no financial failure detail. */
export const ProductHistoryNotice = () => {
  const { t } = useTranslation('billing')
  const access = useProductAccess()
  const capability = useUoaBillingCapability()
  if (access.data?.historyWindowDays === null) return null
  const unavailable = access.isError || access.data?.availability === 'unavailable'
  if (!access.data && !access.isError) return null
  return <Notice tone={unavailable ? 'warning' : 'neutral'} size="sm" data-testid="product-history-notice">
    <div className="flex flex-wrap items-center gap-2">
      <p className="min-w-0 flex-1">{t(unavailable ? 'productAccess.historyUnavailable' : 'productAccess.historyLimited')}</p>
      {unavailable ? <button type="button" className="admin-button admin-button-secondary"
        disabled={access.isFetching} onClick={() => { void access.refetch() }}>{t('recovery.retry')}</button>
        : capability.data?.canManageBilling ? <Link className="admin-button admin-button-secondary"
          to="/admin/billing">{t('productAccess.manageSubscription')}</Link> : null}
    </div>
  </Notice>
}
