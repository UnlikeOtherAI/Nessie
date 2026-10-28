import { useRef, useState } from 'react'
import { isManagerCredits } from '../../../facades/billing/credit-offers'
import { UoaBillingBuyCreditsDialog } from './UoaBillingBuyCreditsDialog'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'
import { useUoaBillingCapability, useUoaBillingCredits } from '../../../facades/billing/hooks'
import { rememberBillingReturn } from '../../../navigation/billing-return'
import { isAppStoreApp } from '../../../lib/app-store-app'
import { Notice } from '../../primitives/Notice'
import { BillingFundingRequest } from './BillingFundingRequest'

const CreditLoadFailure = ({ retry, fetching }: { retry: () => void; fetching: boolean }) => {
  const { t } = useTranslation('billing')
  return <>
    <p>{t('recovery.unavailable')}</p>
    <button className="admin-button admin-button-secondary justify-self-start" type="button"
      disabled={fetching} onClick={retry}>{t('recovery.retry')}</button>
  </>
}

/**
 * A member cannot add credits, so they are offered UOA's request to whoever can, as one button. Without that
 * action they are told who adds credits; nothing sends them to a page they cannot act on.
 */
const MemberFunding = ({ sms }: { sms: boolean }) => {
  const { t } = useTranslation('billing')
  const credits = useUoaBillingCredits()
  if (credits.isError) return <CreditLoadFailure fetching={credits.isFetching}
    retry={() => { void credits.refetch() }} />
  if (!credits.data) return null
  return credits.data.funding_request ? <BillingFundingRequest primary request={credits.data.funding_request} />
    : <p>{t(sms ? 'recovery.smsMemberNext' : 'recovery.member')}</p>
}

/** The embedded frame keeps the selected team and offers the same UOA-authorized purchase dialog. */
const EmbeddedFunding = () => {
  const { t } = useTranslation('billing')
  const credits = useUoaBillingCredits()
  const [open, setOpen] = useState(false)
  const checkout = useRef<Window | null>(null)
  const data = credits.data
  if (credits.isError) return <CreditLoadFailure fetching={credits.isFetching}
    retry={() => { void credits.refetch() }} />
  if (!data || !isManagerCredits(data)) return null
  return <>
    {data.capabilities.can_top_up ? <button className="admin-button admin-button-primary min-h-11" type="button"
      onClick={() => setOpen(true)}>{t('recovery.addCredits')}</button> : <p>{t('buy.noAvailableOffers')}</p>}
    <UoaBillingBuyCreditsDialog credits={data} onClose={() => setOpen(false)} open={open} checkoutWindow={checkout} />
  </>
}

/**
 * The same credit refusal in a chat and in the Designer, with UOA-owned authority. A billing manager in an App
 * Store app is told only that credits ran out: adding them is a purchase, which those apps do not offer.
 */
export const BillingRecoveryNotice = ({ message, sms = false, unconfirmedSms = false, embedded = false }: {
  message?: string; sms?: boolean; unconfirmedSms?: boolean; embedded?: boolean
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
        ) : !capability.data ? null : canManage && isAppStoreApp() ? null
          : canManage && embedded ? <EmbeddedFunding /> : canManage ? (
          <>
            {sms && <p>{t('recovery.smsManagerNext')}</p>}
            <Link className="admin-button admin-button-primary max-w-full whitespace-normal justify-self-start"
              onClick={() => rememberBillingReturn(location.pathname)} to="/admin/billing">
              {t(sms ? 'recovery.addCredits' : 'recovery.manage')}
            </Link>
          </>
        ) : <MemberFunding sms={sms} />}
      </div>
    </Notice>
  )
}
