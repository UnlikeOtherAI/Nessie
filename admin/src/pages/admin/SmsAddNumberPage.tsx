import { useNavigate } from 'react-router-dom'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { smsReviewEnabled } from '../../lib/sms-review'
import { usePhoneNavigation } from '../../layouts/admin-shell/PhoneNavigationProvider'
import { NumberWizard } from '../../components/features/sms/NumberWizard'
import { SmsNumbersPage } from './SmsNumbersPage'

/** Cold links and the Add number doorway share the same list-backed modal. */
export const SmsAddNumberPage = () => {
  const navigate = useNavigate()
  const navigation = usePhoneNavigation()
  const canManage = useIsOrganizationAdmin()
  return <>
    <SmsNumbersPage />
    {canManage && smsReviewEnabled && <NumberWizard onClose={() => {
      if (navigation) navigation.performRouteBack()
      else void navigate('/admin/phone-numbers', { replace: true })
    }} />}
  </>
}
