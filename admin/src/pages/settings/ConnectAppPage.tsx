import { useParams } from 'react-router-dom'
import { AppConnectById } from '../../components/features/apps/AppConnectById'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { appText } from '../../i18n/apps'
import { useBack } from '../../navigation/useBack'

/**
 * One app a person was asked to connect, at an address of its own. The phone apps open it where the web
 * shows the same dialog in place, so a link shared from a phone works here too.
 */
export const ConnectAppPage = () => {
  const { appId = '' } = useParams()
  const close = useBack('/settings/accounts')
  return (
    <SettingsPanel title={appText('detail.app')}>
      <AppConnectById identifier={appId} onClose={close} personalOnly />
    </SettingsPanel>
  )
}
