import { useSearchParams } from 'react-router-dom'

import { EMAIL_ADDRESSES_PATH } from '../../components/features/email-addresses/email-address-paths'
import { EmailAddressWizard } from '../../components/features/email-addresses/EmailAddressWizard'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { EmailAddressesPage } from './EmailAddressesPage'

/**
 * Cold links and every Add email address doorway share the same list-backed
 * flow, as Add number does. Someone who cannot add an address sees the list's
 * explanation instead, and no flow opens over it.
 */
export const AddEmailAddressPage = () => {
  const navigate = useOpenRoute()
  const navigation = usePhoneNavigation()
  const isAdmin = useIsOrganizationAdmin()
  const [params] = useSearchParams()
  const teamId = useAuthSession().me?.context.teamId
  const clientsOnly = params.get('clients') === '1'
  const toList = () => {
    if (navigation) navigation.performRouteBack()
    else void navigate(clientsOnly ? '/comms/accounts' : EMAIL_ADDRESSES_PATH, { replace: true })
  }
  return <>
    <EmailAddressesPage addingTeamAddress={!clientsOnly} />
    {teamId && (isAdmin || clientsOnly) ? (
      <EmailAddressWizard
        clientsOnly={clientsOnly}
        onCancel={toList}
        onFinished={({ clientsChannelId }) => {
          if (!clientsChannelId) toList()
          else void navigate(`/comms/accounts/${encodeURIComponent(clientsChannelId)}`, { replace: true })
        }}
        teamId={teamId}
      />
    ) : null}
  </>
}
