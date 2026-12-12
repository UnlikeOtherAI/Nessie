import { NativeChannelPanel } from '../components/shared/interface/NativeChannelPanel'
import { readNativeShellInfo } from '../lib/native-shell'
import { ChannelPresentation } from '../components/primitives/ChannelPanelHost'
import { ChannelWorkspace } from '../components/features/channels/workspace/ChannelWorkspace'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'

export const ChannelsPage = () => {
  const navigation = usePhoneNavigation()
  return <ChannelPresentation.Provider value={readNativeShellInfo()?.channelPanels === 1 ? NativeChannelPanel : null}>
    <ChannelWorkspace onRouteBack={() => navigation?.performRouteBack()} />
  </ChannelPresentation.Provider>
}
