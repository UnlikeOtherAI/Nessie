import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import { rememberBillingReturn } from '../../../navigation/billing-return'
import { Notice } from '../../primitives/Notice'

/** The same credit refusal in a chat and in the Designer, with UOA-owned authority. */
export const BillingRecoveryNotice = ({ message }: { message?: string } = {}) => {
  const { t } = useTranslation('billing')
  const capability = useUoaBillingCapability()
  const location = useLocation()
  const canManage = capability.data?.canManageBilling === true
  return (
    <Notice tone="warning" role="alert">
      <div className="grid gap-2" data-testid="billing-recovery">
        <p>{message ?? t('recovery.creditsExhausted')}</p>
        {capability.isError ? (
          <>
            <p>{t('recovery.unavailable')}</p>
            <button className="admin-button admin-button-secondary justify-self-start" type="button"
              disabled={capability.isFetching} onClick={() => { void capability.refetch() }}>
              {t('recovery.retry')}
            </button>
          </>
        ) : capability.data ? (
          <>
            {!canManage && <p>{t('recovery.member')}</p>}
            <Link className="admin-button admin-button-primary justify-self-start"
              onClick={() => rememberBillingReturn(location.pathname)}
              to={canManage ? '/admin/billing' : '/settings/usage'}>
              {t(canManage ? 'recovery.manage' : 'recovery.viewUsage')}
            </Link>
          </>
        ) : null}
      </div>
    </Notice>
  )
}
