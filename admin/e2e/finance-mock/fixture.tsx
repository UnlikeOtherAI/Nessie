import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider, Route, Routes, useLocation } from 'react-router-dom'
import { FinancePreviewPage as FinancePage } from '../../src/pages/FinancePreviewPage'
import { FinanceSidebarNav } from '../../src/layouts/admin-shell/FinanceSidebarNav'
import { initializeLocalization } from '../../src/i18n/i18n'
import { NavigationFixtureFrame } from '../support/NavigationFixtureFrame'
import { PhoneContextualRoot } from '../../src/layouts/admin-shell/PhoneContextualRoot'
import { useViewport } from '../../src/hooks/useViewport'
import { retireTeamContent } from '../../src/lib/team-content-context'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { FinanceSharedAssistant, assistantClient } from './shared-assistant'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { LocalizationProvider } from '../../src/providers/LocalizationProvider'
import '../../src/styles.css'

const params = new URLSearchParams(location.search)
const localLanguageSession = { me: null, token: null, sessionMode: 'local' } as unknown as AuthSessionContextValue
const screen = params.get('screen') ?? 'overview'
Object.assign(window, { __financeFixtureRetireTeam: retireTeamContent })
const Fixture = () => {
  const { pathname } = useLocation()
  const phone = !useViewport().atLeast.md
  const menuOnly = phone && pathname === '/finance'
  return <div className="flex h-screen min-h-0 min-w-0 w-full flex-1 bg-[color:var(--main)] text-[color:var(--tx)]">
    <div className={`${menuOnly ? 'block w-full' : 'hidden w-60 md:block'} shrink-0`}>
      {phone ? <PhoneContextualRoot><FinanceSidebarNav preview /></PhoneContextualRoot> : <FinanceSidebarNav preview />}
    </div>
    <main className={`${menuOnly ? 'hidden' : 'flex'} min-h-0 min-w-0 flex-1 flex-col`} data-pathname={pathname}>
      <Routes><Route path="/finance/:screen" element={<FinancePage allowCatalog />} />
        <Route path="*" element={<FinancePage allowCatalog />} /></Routes>
    </main>
  </div>
}
document.documentElement.dataset.theme = params.get('theme') ?? 'nessie'
const root = document.getElementById('root')
if (!root) throw new Error('Finance fixture root is missing')
const fixture = params.get('assistant') === '1' ? <FinanceSharedAssistant><Fixture /></FinanceSharedAssistant> : <Fixture />
const router = createMemoryRouter([{ element: <NavigationFixtureFrame />, children: [{ path: '*', element: fixture }] }], {
  initialEntries: [params.get('entry') === 'menu' ? '/finance' : `/finance/${screen}`],
})
void initializeLocalization().then(() => createRoot(root).render(
<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <ApiClientProvider client={params.get('assistant') === '1' ? assistantClient
    : createApiClient({ baseUrl: '', token: 'finance-mock-fixture' })}>
    <AuthSessionContext.Provider value={localLanguageSession}><LocalizationProvider>
      <RouterProvider router={router} />
    </LocalizationProvider></AuthSessionContext.Provider>
  </ApiClientProvider>
</QueryClientProvider>))
