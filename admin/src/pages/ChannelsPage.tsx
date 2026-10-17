import { ChannelWorkspace } from '../components/features/channels/workspace/ChannelWorkspace'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'

export const ChannelsPage = () => {
  const navigation = usePhoneNavigation()
  return <ChannelWorkspace onRouteBack={() => navigation?.performRouteBack()} />
}
