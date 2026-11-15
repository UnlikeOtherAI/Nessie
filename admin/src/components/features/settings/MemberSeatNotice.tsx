import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import { isAppStoreApp } from '../../../lib/app-store-app'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Notice } from '../../primitives/Notice'

export const isSeatBillingError = (error: unknown): error is ApiClientError =>
  error instanceof ApiClientError && error.status === 409 &&
    (error.code === 'SEAT_CAPACITY_EXCEEDED' || error.code === 'SEAT_PAYMENT_REQUIRED')

export const MemberSeatNotice = ({ error, currentTeam, onClose }: {
  error: ApiClientError; currentTeam: boolean; onClose: () => void
}) => {
  const { t } = useTranslation('settings')
  const capability = useUoaBillingCapability()
  const openRoute = useOpenRoute()
  const financialDetails = currentTeam && capability.data?.canManageBilling === true
  const canManage = currentTeam && capability.data?.canManageBilling === true && !isAppStoreApp()
  return <Notice tone="warning" role="alert">
    <div className="grid gap-2">
      <strong>{!financialDetails ? t('members.invite.accessProblem') : error.code === 'SEAT_PAYMENT_REQUIRED' ? t('members.invite.paymentRequired') : t('members.invite.seatsFull')}</strong>
      <p>{!financialDetails ? t('members.invite.contactAdministrator') : error.code === 'SEAT_PAYMENT_REQUIRED' ? t('members.invite.paymentRecovery') : t('members.invite.seatRecovery')}</p>
      {canManage ? <button className="admin-button admin-button-primary justify-self-start" type="button"
        onClick={() => { onClose(); openRoute('/admin/billing') }}>
        {t('members.invite.reviewBilling')}
      </button> : null}
    </div>
  </Notice>
}
