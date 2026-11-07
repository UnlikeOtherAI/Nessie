import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ThemeProvider } from '../../src/providers/ThemeProvider'
import { FocusModeProvider } from '../../src/providers/FocusModeProvider'
import { LocalizationProvider } from '../../src/providers/LocalizationProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { TransientMenuProvider } from '../../src/layouts/admin-shell/TransientMenuContext'
import { SidebarRail } from '../../src/layouts/admin-shell/SidebarRail'
import { MobileTabBar } from '../../src/layouts/admin-shell/MobileTabBar'
import { TeamOpeningProvider } from '../../src/layouts/admin-shell/TeamOpeningProvider'
import { CommsSidebarNav } from '../../src/layouts/admin-shell/CommsSidebarNav'
import { FinanceSidebarNav } from '../../src/layouts/admin-shell/FinanceSidebarNav'
import { PhoneContextualRoot } from '../../src/layouts/admin-shell/PhoneContextualRoot'
import { FinancePage } from '../../src/pages/FinancePage'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { useViewport } from '../../src/hooks/useViewport'
import { initializeLocalization } from '../../src/i18n/i18n'
import { NavigationFixtureFrame } from '../support/NavigationFixtureFrame'
import '../../src/styles.css'

const noop = () => undefined
const native = new URLSearchParams(location.search).get('native') === '1'
if (native) Object.assign(window, { ReactNativeWebView: { postMessage: noop },
  __nessieNativeShell: { platform: 'ios', formFactor: 'phone',
    screenSections: ['channels', 'comms', 'projects', 'knowledge', 'admin', 'search'] } })
const session = { me: null, token: null, sessionMode: 'local', listSignedInAccounts: async () => [],
  refreshSession: async () => undefined, applyMeResponse: async () => undefined } as unknown as AuthSessionContextValue
const nativeFetch = window.fetch.bind(window)
window.fetch = (input, init) => {
  const value = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const path = new URL(value, location.origin).pathname
  if (!path.startsWith('/api/')) return nativeFetch(input, init)
  const body = path.includes('/news') ? { articles: [], unreadCount: 0, notificationsMuted: false } : []
  return Promise.resolve(new Response(JSON.stringify({ data: body }), { headers: { 'content-type': 'application/json' } }))
}
const Entry = () => {
  const { pathname } = useLocation()
  const phone = !useViewport().atLeast.md
  const finance = pathname === '/finance' || pathname.startsWith('/finance/')
  const menu = phone && pathname === '/finance'
  return <TeamOpeningProvider><div className="flex h-screen min-h-0 bg-[color:var(--main)] text-[color:var(--tx)]">
    {!phone ? <SidebarRail pathname={pathname} onLogout={noop} onCreateAgent={noop}
      onCreateChannel={noop} onCreateMessage={noop} onCreateProject={noop} /> : null}
    {finance && !phone ? <div className="w-60 shrink-0"><FinanceSidebarNav /></div> : null}
    <main className="flex min-h-0 min-w-0 flex-1 flex-col pb-16 md:pb-0">
      {menu ? <PhoneContextualRoot><FinanceSidebarNav /></PhoneContextualRoot>
        : finance ? <FinancePage /> : native ? <PhoneContextualRoot><CommsSidebarNav /></PhoneContextualRoot>
          : <ScreenHeader title="Clients" />}
    </main>
    {phone && !native ? <MobileTabBar /> : null}
  </div></TeamOpeningProvider>
}
const router = createMemoryRouter([{ element: <NavigationFixtureFrame />,
  children: [{ path: '/finance/:screen', element: <Entry /> }, { path: '*', element: <Entry /> }] }],
{ initialEntries: ['/comms'] })
await initializeLocalization()
createRoot(document.getElementById('root')!).render(<AuthSessionContext.Provider value={session}>
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ApiClientProvider client={createApiClient({ baseUrl: '', token: 'finance-shell-fixture' })}>
      <ThemeProvider><LocalizationProvider><FocusModeProvider><ToastProvider><TransientMenuProvider>
        <RouterProvider router={router} />
      </TransientMenuProvider></ToastProvider></FocusModeProvider></LocalizationProvider></ThemeProvider>
    </ApiClientProvider>
  </QueryClientProvider>
</AuthSessionContext.Provider>)
