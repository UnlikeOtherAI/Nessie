import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider } from '@nessie/client-core'
import { AppDetailPage } from '../../src/pages/AppDetailPage'
import { PolicyPage } from '../../src/pages/PolicyPage'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { initializeLocalization } from '../../src/i18n/i18n'
import { NavigationFixtureFrame } from '../support/NavigationFixtureFrame'
import { makeBooksUiFixture } from './data'
import '../../src/styles.css'

if (!import.meta.env.DEV || !['localhost', '127.0.0.1'].includes(location.hostname))
  throw Error('The synthetic books fixture is local development only.')
const params = new URLSearchParams(location.search)
const data = makeBooksUiFixture(params.get('mode') ?? 'ready', params.get('role') ?? 'member')
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const router = createMemoryRouter([{ element: <NavigationFixtureFrame />, children: [
  { path: '/admin/apps', element: <p data-testid="apps-home">Apps</p> },
  { path: '/admin/apps/:slug', element: <div className="h-screen"><AppDetailPage /></div> },
  { path: '/admin/advanced/access-rules', element: <div className="h-screen" data-testid="policy-home"><PolicyPage /></div> },
] }], { initialEntries: ['/admin/apps', '/admin/apps/xero'], initialIndex: 1 })
activateTeamContent({ apiOrigin: location.origin, userId: data.me.user.id,
  organizationId: data.me.context.organizationId, teamId: data.me.context.teamId })
const Fixture = () => {
  const [me, setMe] = useState(data.me)
  Object.assign(window, { __financeBooksFixture: { ...data, switchPrincipal: () => setMe({
    ...me, context: { ...me.context, teamId: null } }), router } })
  return <QueryClientProvider client={queries}>
    <AuthSessionContext.Provider value={{ me } as AuthSessionContextValue}>
      <ApiClientProvider client={data.client}><RouterProvider router={router} /></ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>
}
await initializeLocalization()
createRoot(document.getElementById('root')!).render(<Fixture />)
