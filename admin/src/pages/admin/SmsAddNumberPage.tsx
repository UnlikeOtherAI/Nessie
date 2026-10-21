import { useOpenRoute } from '../../navigation/useOpenRoute'

import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useSmsConfigured } from '../../facades/sms/hooks'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { NumberWizard } from '../../components/features/sms/NumberWizard'
import { SmsNumbersPage } from './SmsNumbersPage'

/**
 * Cold links and the Add number doorway share the same list-backed modal. A server without the SMS
 * provider shows the list's explanation instead, and no wizard opens over it.
 */
export const SmsAddNumberPage = () => {
  const navigate = useOpenRoute()
  const navigation = usePhoneNavigation()
  const canManage = useIsOrganizationAdmin()
  const configured = useSmsConfigured()
  return <>
    <SmsNumbersPage />
    {canManage && configured && <NumberWizard onClose={() => {
      if (navigation) navigation.performRouteBack()
      else void navigate('/admin/phone-numbers', { replace: true })
    }} />}
  </>
}
