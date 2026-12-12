import { useEffect } from 'react'
import { useOpenRoute } from '../../src/navigation/useOpenRoute'
import { usePhoneNavigation } from '../../src/navigation/PhoneNavigationContext'
import { Outlet, useLocation, useOutlet } from 'react-router-dom'
import { PhoneNavigationViewport } from '../../src/layouts/admin-shell/PhoneNavigationViewport'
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

const FixtureOutlet = () => {
  const outlet = useOutlet()
  const location = useLocation()
  const retained = new URLSearchParams(window.location.search).get('retained')
  return retained === '1' || retained === 'split'
    ? <div className="flex h-screen min-h-0 flex-col"><PhoneNavigationViewport layout={retained === 'split' ? 'split' : 'single'} pathname={location.pathname}>
      {outlet}
    </PhoneNavigationViewport></div>
    : <Outlet />
}

/** The production Back/ledger providers around route-driven consumer fixtures. */
export const NavigationFixtureFrame = () => (
  <LocalBackProvider><PhoneNavigationProvider><FixtureHistory /><ShellStateProvider value={shell}>
    <FixtureOutlet />
  </ShellStateProvider></PhoneNavigationProvider></LocalBackProvider>
)
