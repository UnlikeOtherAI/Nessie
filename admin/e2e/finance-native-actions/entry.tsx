import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { activateTeamContent } from '../../src/lib/team-content-context'
import i18n, { initializeLocalization } from '../../src/i18n/i18n'
import copy from '../../src/i18n/locales/en-GB/financeNativeActions.json'
import { makeMe } from '../live-entitlements/data'
import { NavigationFixtureFrame } from '../support/NavigationFixtureFrame'
import { FinanceNativeActionsFixture } from './Fixture'
import '../../src/styles.css'

if (!import.meta.env.DEV || import.meta.env.VITE_FINANCE_NATIVE_ACTIONS_FIXTURE !== '1'
  || !['localhost', '127.0.0.1'].includes(location.hostname))
  throw new Error('The synthetic Finance review fixture requires an explicit local development flag.')

const me = makeMe('member')
me.user.superAdmin = true
activateTeamContent({ apiOrigin: location.origin, userId: me.user.id,
  organizationId: me.context.organizationId, teamId: me.context.teamId! })
const router = createMemoryRouter([{ element: <NavigationFixtureFrame />, children: [
  { path: '/finance/live/drafts', element: <FinanceNativeActionsFixture /> },
] }], { initialEntries: ['/finance/live/drafts'] })
await initializeLocalization()
i18n.addResourceBundle('en-GB', 'financeNativeActions', copy, true, true)
await i18n.changeLanguage('en-GB')
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={new QueryClient()}>
  <AuthSessionContext.Provider value={{ me } as AuthSessionContextValue}>
    <RouterProvider router={router} />
  </AuthSessionContext.Provider>
</QueryClientProvider>)
