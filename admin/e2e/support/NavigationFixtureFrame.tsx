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

/** The production Back/ledger providers around route-driven consumer fixtures. */
export const NavigationFixtureFrame = () => (
  <LocalBackProvider><PhoneNavigationProvider><ShellStateProvider value={shell}>
    <Outlet />
  </ShellStateProvider></PhoneNavigationProvider></LocalBackProvider>
)
