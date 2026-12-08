import { SectionFeatureGate } from '../../src/layouts/admin-shell/SectionFeatureGate'
import { retireTeamContent } from '../../src/lib/team-content-context'
import { updateFinanceMock } from '../../src/components/features/finance/mock-store'
import { applyFinanceCommand } from '../../src/components/features/finance/finance-transition'
import { receiptNavigationPath } from '../../src/components/features/finance/receipt-route'
import { NativeTabMenu } from '../../src/layouts/admin-shell/NativeTabMenu'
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
import { TopBar } from '../../src/layouts/admin-shell/TopBar'
import { SidebarRail } from '../../src/layouts/admin-shell/SidebarRail'
import { MobileTabBar } from '../../src/layouts/admin-shell/MobileTabBar'
import { TeamOpeningProvider } from '../../src/layouts/admin-shell/TeamOpeningProvider'
import { CommsSidebarNav } from '../../src/layouts/admin-shell/CommsSidebarNav'
import { FinanceSidebarNav } from '../../src/layouts/admin-shell/FinanceSidebarNav'
import { PhoneContextualRoot } from '../../src/layouts/admin-shell/PhoneContextualRoot'
import { FinancePreviewPage as FinancePage } from '../../src/pages/FinancePreviewPage'
import { FinanceNativeHome } from '../../src/components/features/finance/native-summary/FinanceNativeHome'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { useViewport } from '../../src/hooks/useViewport'
import { initializeLocalization } from '../../src/i18n/i18n'
import { NavigationFixtureFrame } from '../support/NavigationFixtureFrame'
import '../../src/styles.css'

const noop = () => undefined
const params = new URLSearchParams(location.search)
const native = params.get('native') === '1'
if (native) Object.assign(window, { ReactNativeWebView: { postMessage: noop },
  __nessieNativeShell: { platform: 'ios', formFactor: 'phone',
    screenSections: ['channels', 'comms', 'projects', 'knowledge', 'admin', 'search'] } })
const session = { me: {
  auth: { providerId: 'local', providerType: 'local-bootstrap', autoRedirectToSso: false },
  session: { issuedAt: '2026-11-07T12:00:00Z', sessionId: 'section-feature-preview' },
  memberships: [],
  user: { id: 'feature-flag-reader', displayName: 'Preview reader', email: 'preview@example.test',
    roleIds: [params.get('role') ?? 'member'], superAdmin: params.get('super') !== '0', preferences: {} },
  context: { organizationId: 'preview-org', projectId: 'preview-project', teamId: 'preview-team' },
  teams: [],
}, token: null, sessionMode: 'local', listSignedInAccounts: async () => [],
  refreshSession: async () => undefined, applyMeResponse: async () => undefined } as unknown as AuthSessionContextValue
const nativeFetch = window.fetch.bind(window)
window.fetch = (input, init) => {
  const value = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const path = new URL(value, location.origin).pathname
  if (!path.startsWith('/api/')) return nativeFetch(input, init)
  if (path === '/api/auth/me/preferences' && params.get('preferenceError') === '1') {
    return Promise.resolve(new Response(JSON.stringify({ error: { message: 'Preference unavailable' } }), { status: 503 }))
  }
  if (params.get('search') === 'visible' && path === '/api/users') {
    return Promise.resolve(new Response(JSON.stringify({ data: [{
      id: 'preview-researcher', displayName: 'Project researcher', email: 'researcher@example.test', roleIds: [],
    }] }), { headers: { 'content-type': 'application/json' } }))
  }
  const body = path.includes('/news') ? { articles: [], unreadCount: 0, notificationsMuted: false } : []
  return Promise.resolve(new Response(JSON.stringify({ data: body }), { headers: { 'content-type': 'application/json' } }))
}
const Entry = () => {
  const { pathname } = useLocation()
  const phone = !useViewport().atLeast.md
  const searchVisible = params.get('search') === 'visible'
  const finance = pathname === '/finance' || pathname.startsWith('/finance/')
  const menu = phone && pathname === '/finance'
  return <TeamOpeningProvider><div className="flex h-screen min-h-0 flex-col bg-[color:var(--main)] text-[color:var(--tx)]">
    {searchVisible ? <TopBar onLogout={noop} showAccountMenu={false} /> : null}
    <div className="flex min-h-0 flex-1">
    {!phone ? <SidebarRail searchVisible={searchVisible} pathname={pathname} onLogout={noop} onCreateAgent={noop}
      onCreateChannel={noop} onCreateMessage={noop} onCreateProject={noop} /> : null}
    {finance && !phone ? <div className="w-60 shrink-0"><FinanceSidebarNav /></div> : null}
    <main data-pathname={pathname} className="flex min-h-0 min-w-0 flex-1 flex-col pb-16 md:pb-0">
      {menu ? <PhoneContextualRoot><FinanceSidebarNav /></PhoneContextualRoot>
        : pathname === '/finance/live' ? <FinanceNativeHome /> : finance ? <FinancePage />
          : native ? <PhoneContextualRoot><CommsSidebarNav /></PhoneContextualRoot>
          : <ScreenHeader title={pathname.startsWith('/dev') ? 'Computers' : 'Clients'} />}
    </main>
    {phone && !native ? <MobileTabBar /> : null}
    {native ? <NativeTabMenu /> : null}
    </div>
  </div></TeamOpeningProvider>
}
const router = createMemoryRouter([{ element: <SectionFeatureGate><NavigationFixtureFrame /></SectionFeatureGate>,
  children: [{ path: '/finance/:screen', element: <Entry /> }, { path: '*', element: <Entry /> }] }],
{ initialEntries: [params.get('path') ?? '/comms'] })
Object.assign(window, { __financeFixtureRetireTeam: retireTeamContent })
// One explicit local-fixture failure before a receipt/invoice Save reaches its commit.
// Normal product code has no network dependency or test failure flag for local saves.
let failSave = params.get('saveFailure') === 'once'
document.addEventListener('click', event => {
  const node = event.target instanceof Element ? event.target.closest('[data-finance-node]') : null
  if (!failSave || !['button_301', 'button_942'].includes(node?.getAttribute('data-finance-node') ?? '')) return
  failSave = false
  event.preventDefault(); event.stopImmediatePropagation()
  const screen = router.state.location.pathname.split('/').at(-1)!
  let path = ''
  updateFinanceMock(current => {
    let result = applyFinanceCommand(current, { screen, nodeId: 'fixture-save-failed',
      actions: [{ type: 'navigation', targetRoute: 'offline' }] })
    if (result.session.records.receipts.pendingLeave) result = applyFinanceCommand(result.session,
      { screen, nodeId: 'receipt-leave-keep', actions: [] })
    path = receiptNavigationPath('offline', result.session)
    return result.session
  })
  void router.navigate(path)
}, true)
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
