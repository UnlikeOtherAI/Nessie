import type { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'
import { useSeatNotice } from '../../../components/features/settings/MemberSeatNotice'
import type { AdminSheet } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'

export function SeatNotice({ sheet, error, ...frame }: AccountFrame & { sheet: AdminSheet; error: ApiClientError }) {
  const { t, capability, openRoute, financialDetails, canManage, title, recovery } = useSeatNotice(error)
  const { t: billing } = useTranslation('billing')
  const items = [...sheet.items]
  items.push({ id: 'seat', kind: 'notice', tone: 'warning',
    label: t(financialDetails ? title : 'members.invite.accessProblem') })
  if (!capability.isPending) items.push({ id: 'recovery', kind: 'notice',
    label: t(!financialDetails ? 'members.invite.contactAdministrator'
      : canManage ? recovery : 'members.invite.supportRecovery') })
  if (canManage) items.push({ id: 'review', kind: 'button', label: t('members.invite.reviewBilling'),
    run: () => { sheet.close(); void openRoute('/admin/billing') } })
  if (financialDetails && (!canManage || error.code === 'SEAT_CAPACITY_EXCEEDED')) {
    items.push({ id: 'support', kind: 'button', label: billing('recovery.contactSupport'),
      run: () => void openExternalUrl('mailto:support@nessie.works') })
  }
  return <AdminContent {...frame} sheet={{ ...sheet, items }} />
}
