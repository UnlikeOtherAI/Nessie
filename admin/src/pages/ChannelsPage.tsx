import { ChannelWorkspace } from '../components/features/channels/workspace/ChannelWorkspace'
import { usePhoneNavigation } from '../layouts/admin-shell/PhoneNavigationProvider'

export const ChannelsPage = () => {
  const navigation = usePhoneNavigation()
  return <ChannelWorkspace onRouteBack={() => navigation?.performRouteBack()} />
}
