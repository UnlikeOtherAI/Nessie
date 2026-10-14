import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'
import { useUoaBillingCapability, useUoaBillingCredits } from '../../../facades/billing/hooks'
import { rememberBillingReturn } from '../../../navigation/billing-return'
import { Notice } from '../../primitives/Notice'
import { BillingFundingRequest } from './BillingFundingRequest'

const MemberSmsFunding = () => {
  const { t } = useTranslation('billing')
  const credits = useUoaBillingCredits()
  if (credits.isError) return (
    <>
      <p>{t('recovery.unavailable')}</p>
      <button className="admin-button admin-button-secondary justify-self-start" type="button"
        disabled={credits.isFetching} onClick={() => { void credits.refetch() }}>{t('recovery.retry')}</button>
    </>
  )
  return credits.data?.funding_request ? <BillingFundingRequest primary request={credits.data.funding_request} /> : null
}

/** The same credit refusal in a chat and in the Designer, with UOA-owned authority. */
export const BillingRecoveryNotice = ({ message, sms = false, unconfirmedSms = false }: {
  message?: string; sms?: boolean; unconfirmedSms?: boolean
} = {}) => {
  const { t } = useTranslation('billing')
  const capability = useUoaBillingCapability()
  const location = useLocation()
  const canManage = capability.data?.canManageBilling === true
  return (
    <Notice tone="warning" role="alert">
      <div className="grid gap-2" data-testid="billing-recovery">
        <p>{message ?? t(sms ? 'recovery.smsCreditsNotSent' : 'recovery.creditsExhausted')}</p>
        {unconfirmedSms ? (
          <a className="admin-button admin-button-secondary max-w-full whitespace-normal justify-self-start"
            href="mailto:support@nessie.works">{t('recovery.contactSupport')}</a>
        ) : capability.isError ? (
          <>
            <p>{t('recovery.unavailable')}</p>
            <button className="admin-button admin-button-secondary justify-self-start" type="button"
              disabled={capability.isFetching} onClick={() => { void capability.refetch() }}>
              {t('recovery.retry')}
            </button>
          </>
        ) : capability.data ? (
          <>
            {sms ? <p>{t(canManage ? 'recovery.smsManagerNext' : 'recovery.smsMemberNext')}</p>
              : !canManage && <p>{t('recovery.member')}</p>}
            {sms && !canManage && <MemberSmsFunding />}
            <Link className={`admin-button ${sms && !canManage ? 'admin-button-secondary' : 'admin-button-primary'}
              max-w-full whitespace-normal justify-self-start`}
              onClick={() => rememberBillingReturn(location.pathname)}
              to={canManage ? '/admin/billing' : '/settings/usage'}>
              {t(canManage ? sms ? 'recovery.addCredits' : 'recovery.manage' : 'recovery.viewUsage')}
            </Link>
          </>
        ) : null}
      </div>
    </Notice>
  )
}
