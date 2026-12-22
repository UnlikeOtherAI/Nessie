import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import { isAppStoreApp } from '../../../lib/app-store-app'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Notice } from '../../primitives/Notice'
import { BillingSupportLink } from '../billing/BillingSupportLink'

export const isSeatBillingError = (error: unknown): error is ApiClientError =>
  error instanceof ApiClientError && (
    (error.status === 409 && error.code === 'SEAT_CAPACITY_EXCEEDED')
    || (error.status === 402 && error.code === 'BILLING_SETUP_REQUIRED')
    || (error.status === 402 && error.code === 'MEMBER_BILLING_REQUIRED')
    || ([402, 409].includes(error.status) && error.code === 'SEAT_PAYMENT_REQUIRED'))

export function useSeatNotice(error: ApiClientError) {
  const { t } = useTranslation('settings')
  const capability = useUoaBillingCapability()
  const openRoute = useOpenRoute()
  // Both rosters are inside the selected organisation; its billing authority covers every team.
  const financialDetails = capability.isSuccess && capability.data.canManageBilling === true
  const canManage = financialDetails && !isAppStoreApp()
  const title = error.code === 'BILLING_SETUP_REQUIRED' ? 'members.invite.setupRequired'
    : error.code === 'MEMBER_BILLING_REQUIRED' ? 'members.invite.billingReviewRequired'
      : error.code === 'SEAT_PAYMENT_REQUIRED' ? 'members.invite.paymentRequired' : 'members.invite.seatsFull'
  const recovery = error.code === 'BILLING_SETUP_REQUIRED' ? 'members.invite.setupRecovery'
    : error.code === 'MEMBER_BILLING_REQUIRED' ? 'members.invite.billingReviewRecovery'
      : error.code === 'SEAT_PAYMENT_REQUIRED' ? 'members.invite.paymentRecovery' : 'members.invite.seatRecovery'
  return { t, capability, openRoute, financialDetails, canManage, title, recovery }
}

export const MemberSeatNotice = ({ error, onClose }: {
  error: ApiClientError; onClose: () => void
}) => {
  const { t, capability, openRoute, financialDetails, canManage, title, recovery } = useSeatNotice(error)
  return <Notice tone="warning" role="alert">
    <div className="grid gap-2">
      <strong>{!financialDetails ? t('members.invite.accessProblem') : t(title)}</strong>
      {!capability.isPending && <p>{!financialDetails ? t('members.invite.contactAdministrator')
        : isAppStoreApp() ? t('members.invite.supportRecovery')
          : t(recovery)}</p>}
      {canManage ? <button className="admin-button admin-button-primary justify-self-start" type="button"
        onClick={() => { onClose(); openRoute('/admin/billing') }}>
        {t('members.invite.reviewBilling')}
      </button> : financialDetails && isAppStoreApp() ? <BillingSupportLink /> : null}
      {canManage && error.code === 'SEAT_CAPACITY_EXCEEDED' && <BillingSupportLink />}
    </div>
  </Notice>
}
