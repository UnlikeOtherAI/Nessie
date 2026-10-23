import { useEffect } from 'react'
import { useOpenRoute } from '../../src/navigation/useOpenRoute'
import { usePhoneNavigation } from '../../src/navigation/PhoneNavigationContext'
import { Outlet } from 'react-router-dom'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { ShellStateProvider, type ShellState } from '../../src/providers/ShellStateContext'

const noop = () => undefined
const shell: ShellState = {
  onCreateAgent: noop, onCreateChannel: noop, onLogout: noop,
  onSelectAgent: noop, openDrawer: noop,
  controls: { account: null, team: null }, rootItemsEnabled: false,
  shellItems: { items: [], handlers: {} }, teamLabel: 'Fixture team',
}

const FixtureHistory = () => {
  const navigation = usePhoneNavigation()
  const openRoute = useOpenRoute()
  useEffect(() => {
    Object.assign(window, { __fixtureHistoryBack: () => navigation?.history.goBack(),
      __fixtureOpenRoute: (path: string) => openRoute(path) })
    return () => {
      Reflect.deleteProperty(window, '__fixtureHistoryBack')
      Reflect.deleteProperty(window, '__fixtureOpenRoute')
    }
  }, [navigation, openRoute])
  return null
}

/** The production Back/ledger providers around route-driven consumer fixtures. */
export const NavigationFixtureFrame = () => (
  <LocalBackProvider><PhoneNavigationProvider><FixtureHistory /><ShellStateProvider value={shell}>
    <Outlet />
  </ShellStateProvider></PhoneNavigationProvider></LocalBackProvider>
)
