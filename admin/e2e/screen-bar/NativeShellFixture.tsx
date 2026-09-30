import { useLocation } from 'react-router-dom'
import { SHELL_LAYER_KEY } from '@nessie/screen-bar'
import { buildShellBar } from '../../src/layouts/admin-shell/shell-bar'
import { usePhoneNavigation } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { useNativeShellInfo, usePhoneLayout } from '../../src/navigation/mobile-shell'
import type { PublishedShellItems } from '../../src/navigation/screen-bar'
import { useScreenBar } from '../../src/navigation/useScreenBar'

/** Exercise the real split shell descriptor through the native app renderer. */
export const NativeShellFixture = ({ items }: { items: PublishedShellItems }) => {
  const location = useLocation()
  const native = useNativeShellInfo()
  const phoneLayout = usePhoneLayout()
  const history = usePhoneNavigation()?.history
  useScreenBar(buildShellBar('Example team', items, {
    showAccount: location.pathname === '/channels', canBack: history?.canBack ?? false, canForward: history?.canForward ?? false,
    labels: { back: 'Back', forward: 'Forward', search: 'Search', help: 'Help' },
    onBack: () => history?.goBack(), onForward: () => history?.goForward(),
    onSearch: () => {}, onHelp: () => {},
  }), { active: native !== null && !phoneLayout, layerKey: SHELL_LAYER_KEY })
  return null
}
