import { Suspense, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import { useUoaOrganisationBilling } from '../../../facades/billing/organisation'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import { rememberBillingReturn } from '../../../navigation/billing-return'
import { isAppStoreApp } from '../../../lib/app-store-app'
import { Notice } from '../../primitives/Notice'
import { BillingFundingRequest } from './BillingFundingRequest'
import { BillingSupportLink } from './BillingSupportLink'

// The purchase dialog loads when Add credits is pressed, not with every notice.
const UoaBillingBuyCreditsDialog = lazyDoorway(() => import('./UoaBillingBuyCreditsDialog')
  .then((module) => module.UoaBillingBuyCreditsDialog))

const CreditLoadFailure = ({ retry, fetching, message }: {
  retry: () => void; fetching: boolean; message?: string
}) => {
  const { t } = useTranslation('billing')
  return <>
    <p>{message ?? t('recovery.unavailable')}</p>
    <button className="admin-button admin-button-secondary justify-self-start" type="button"
      disabled={fetching} onClick={retry}>{t('recovery.retry')}</button>
  </>
}

/**
 * Everyone without organisation billing authority — members and team-only admins — reads the same out-of-tokens
 * sentence and one line sending them to their team admin; no financial detail and no billing link, which would be
 * dead for them. A refused SMS keeps its request button: the notification POST rechecks recipients in UOA.
 */
const MemberFunding = ({ sms }: { sms: boolean }) => {
  const { t } = useTranslation('billing')
  if (!sms) return <p className="text-sm text-[color:var(--tx2)]">{t('recovery.member')}</p>
  return <>
    <p>{t('recovery.smsMemberNext')}</p>
    <BillingFundingRequest primary />
  </>
}

/** The embedded frame keeps the selected team and offers the same UOA-authorized purchase dialog. */
const EmbeddedFunding = () => {
  const { t } = useTranslation('billing')
  const overview = useUoaOrganisationBilling()
  const [open, setOpen] = useState(false)
  const checkout = useRef<Window | null>(null)
  if (overview.isError) return <CreditLoadFailure fetching={overview.isFetching}
    retry={() => { void overview.refetch() }} />
  const funding = overview.data?.sections.funding
  if (!funding) return null
  if (funding.state === 'pending_reconciliation') return <p role="status">{funding.message}</p>
  if (funding.state !== 'confirmed') return <CreditLoadFailure fetching={overview.isFetching}
    message={funding.message} retry={() => { void overview.refetch() }} />
  const data = funding.data
  return <>
    {data.capabilities.can_top_up ? <button className="admin-button admin-button-primary min-h-11" type="button"
      onClick={() => setOpen(true)} onFocus={UoaBillingBuyCreditsDialog.preload}
      onPointerEnter={UoaBillingBuyCreditsDialog.preload}>{t('recovery.addCredits')}</button>
      : <p>{t('buy.noAvailableOffers')}</p>}
    {/* Drawn only while open: the dialog keeps nothing while closed, its offer choice starts afresh each time. */}
    {open ? <Suspense fallback={null}>
      <UoaBillingBuyCreditsDialog credits={data} onClose={() => setOpen(false)} open checkoutWindow={checkout} />
    </Suspense> : null}
  </>
}

/**
 * The same credit refusal in a chat and in the Designer, with UOA-owned authority. Everyone reads the same
 * out-of-tokens sentence; only organisation owners and admins (UOA's organisation billing managers) get the
 * button to billing. A billing manager in an App Store app can contact support; adding credits is a purchase,
 * which those apps do not offer.
 */
export const BillingRecoveryNotice = ({ message, sms = false, unconfirmedSms = false, embedded = false }: {
  message?: string; sms?: boolean; unconfirmedSms?: boolean; embedded?: boolean
} = {}) => {
  const { t } = useTranslation('billing')
  const capability = useUoaBillingCapability({ pollForAttention: true })
  const location = useLocation()
  const canManage = capability.data?.canManageBilling === true
  return (
    <Notice tone="warning" role="alert">
      <div className="grid gap-2" data-testid="billing-recovery">
        <p>{message ?? t(sms ? 'recovery.smsCreditsNotSent' : 'recovery.creditsExhausted')}</p>
        {unconfirmedSms ? (
          <BillingSupportLink />
        ) : capability.isError ? (
          <>
            <p>{t('recovery.unavailable')}</p>
            <button className="admin-button admin-button-secondary justify-self-start" type="button"
              disabled={capability.isFetching} onClick={() => { void capability.refetch() }}>
              {t('recovery.retry')}
            </button>
          </>
        ) : !capability.data ? null : canManage && isAppStoreApp() ? <BillingSupportLink />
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
