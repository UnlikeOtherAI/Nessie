import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import { isAppStoreApp } from '../../../lib/app-store-app'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Notice } from '../../primitives/Notice'

export const isSeatCapacityError = (error: unknown): boolean =>
  error instanceof ApiClientError && error.status === 409 && error.code === 'SEAT_CAPACITY_EXCEEDED'

export const MemberSeatNotice = ({ currentTeam, onClose }: { currentTeam: boolean; onClose: () => void }) => {
  const { t } = useTranslation('settings')
  const capability = useUoaBillingCapability()
  const openRoute = useOpenRoute()
  const canManage = currentTeam && capability.data?.canManageBilling === true && !isAppStoreApp()
  return <Notice tone="warning" role="alert">
    <div className="grid gap-2">
      <strong>{t('members.invite.seatsFull')}</strong>
      <p>{t('members.invite.seatRecovery')}</p>
      {canManage ? <button className="admin-button admin-button-primary justify-self-start" type="button"
        onClick={() => { onClose(); openRoute('/admin/billing') }}>
        {t('members.invite.reviewBilling')}
      </button> : null}
    </div>
  </Notice>
}
