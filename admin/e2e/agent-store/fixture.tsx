import { ApiClientProvider } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom'

import { AgentStoreSection } from '../../src/components/features/agent-store/AgentStoreSection'
import { AppsCatalogue } from '../../src/components/features/apps/AppsCatalogue'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { useTrackLocationKey } from '../../src/navigation/redirect'
import { AgentStoreReviewPage } from '../../src/pages/admin/AgentStoreReviewPage'
import { AgentStoreSubmissionPage } from '../../src/pages/admin/AgentStoreSubmissionPage'
import { AgentListingPage } from '../../src/pages/AgentListingPage'
import { AgentPublishPage } from '../../src/pages/AgentPublishPage'
import { AgentStorePage } from '../../src/pages/AgentStorePage'
import { AppDetailPage } from '../../src/pages/AppDetailPage'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { shellBootFixture } from '../navigation/shell-boot-fixture.mjs'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { useTeamContentContext } from '../../src/providers/useTeamContentContext'
import { requestUrl } from '../support/request-url'
import { AGENT_NEW } from './fixture-data'
import { fixtureClient } from './fixture-server'
import { NavigationAgentDestination } from '../support/NavigationAgentDestination'
import { ConnectionsPage } from '../../src/pages/settings/ConnectionsPage'
import { NavigationFixtureFrame } from '../support/NavigationFixtureFrame'
import { withModelAccountAnswers } from '../support/model-account-client'
import '../../src/styles.css'
import '../../src/providers/notifications.css'
import type { MeResponse } from '@nessie/schemas'

/**
 * The Agent Store's screens over a stubbed API
 * (docs/plans/2026-10-05-agent-store/04-ui.md).
 *
 * The real pages render at their real addresses in a memory router; only the
 * transport is fake (`fixture-server.ts`), and every write lands on
 * `window.__agentStore.calls` for the runner. `?at=` is the address to open;
 * `?scenario=apps` is the App Store's All apps tier, which shares its shelf,
 * grid and toolbar with the Agent Store and is photographed before and after
 * that extraction. The publish flow's and the review's servers have their
 * own moods (`fixture-publish.ts`, `fixture-review.ts`).
 */

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'store'
const navigationJourney = params.get('navigation') === '1'
const basename = params.get('basename') ?? '/'
const superAdmin = params.get('superAdmin') === '1'
const role = params.get('role') ?? 'member'

window.localStorage.setItem('nessie.admin.token', 'agent-store-e2e')
window.localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ token: 'agent-store-e2e', mode: 'imported' }))
window.fetch = async (input) => {
  const url = new URL(requestUrl(input), window.location.origin)
  if (url.pathname === '/api/shell/boot') {
    // Boot carries the account this same stub answers `/api/auth/me` with.
    const session = await (await window.fetch('/api/auth/me')).json() as { data: MeResponse }
    return Response.json({ data: shellBootFixture(session.data) })
  }
  if (url.pathname === '/api/auth/me') {
    return Response.json({ data: {
      auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
      context: {
        bootstrapMode: false,
        organizationId: '70000000-0000-4000-8000-000000000001',
        projectId: '70000000-0000-4000-8000-000000000009',
        teamId: '70000000-0000-4000-8000-000000000002',
      },
      session: { issuedAt: '2026-10-05T00:00:00.000Z', sessionId: 'agent-store-e2e' },
      user: {
        displayName: 'Fixture member',
        email: 'fixture@example.test',
        id: '70000000-0000-4000-8000-000000000003',
        roleIds: [role],
        superAdmin,
      },
    } })
  }
  return Response.json({ data: [] })
}

/** A doorway followed out of the screens under test lands here, and says where it went. */
const LeftTo = () => {
  const location = useLocation()
  const state: unknown = location.state
  const returnTo = state && typeof state === 'object' && 'returnTo' in state ? String(state.returnTo) : undefined
  return <p data-return-to={returnTo} data-testid="left-to">{`${location.pathname}${location.search}`}</p>
}

/**
 * The shell's phone navigation provider records the current entry for every
 * automatic redirect; without it a redirect issued after the first one (the
 * legacy `?add=true` strip, then the install dialog) is dropped as stale.
 */
const TrackLocationKey = ({ children }: { children: ReactNode }) => {
  useTrackLocationKey()
  return <>{children}</>
}

const framed = (body: ReactNode) => {
  const content = <div className="h-screen bg-[color:var(--main)] text-[color:var(--tx)]" data-ready="true">{body}</div>
  return navigationJourney ? content
    : <TrackLocationKey><LocalBackProvider>{content}</LocalBackProvider></TrackLocationKey>
}

/**
 * The app mounts its screens inside the shell, once the session has named whose
 * content this tab shows. A toast is fenced to that content, so one mounted
 * before it exists would drop everything pushed to it; the fixture has no
 * shell, so it waits the same way.
 */
const WhenSignedIn = ({ children }: { children: ReactNode }) =>
  (useTeamContentContext().key === null ? null : <>{children}</>)

const entry = params.get('at') ?? (scenario === 'apps' ? '/apps-fixture' : '/admin/agent-store')

const routeDefinitions = [
  ...(navigationJourney ? [{ element: framed(<NavigationAgentDestination />), path: '/admin/agents/:agentId' }] : []),
  { element: framed(<ConnectionsPage />), path: '/settings/accounts' },
  { element: framed(<AppDetailPage />), path: '/admin/apps/:slug' },
  {
    // The same ancestors the baseline capture was taken under, so the
    // comparison measures the catalogue and nothing around it.
    element: (
      <main className="min-h-screen bg-[color:var(--main)] text-[color:var(--tx)]">
        <div className="flex h-screen flex-col" data-testid="apps-fixture-root">
          <AppsCatalogue onAddCustomApp={() => undefined} />
        </div>
      </main>
    ),
    path: '/apps-fixture',
  },
  { element: framed(<AgentStorePage />), path: '/admin/agent-store' },
  { element: framed(<AgentListingPage />), path: '/admin/agent-store/:slug' },
  { element: framed(<AgentPublishPage />), path: '/admin/agents/:agentId/publish' },
  { element: framed(<AgentStoreReviewPage />), path: '/admin/advanced/agent-store-review' },
  { element: framed(<AgentStoreSubmissionPage />), path: '/admin/advanced/agent-store-review/:versionId' },
  // The agent page's own section, alone: the page around it is not the store's to test.
  {
    element: framed(
      <div className="p-6" data-testid="agent-section-host"><AgentStoreSection agentId={AGENT_NEW} /></div>,
    ),
    path: '/fixture/agent-section',
  },
  { element: framed(<LeftTo />), path: '*' },
]
const router = createMemoryRouter(navigationJourney
  ? [{ element: <NavigationFixtureFrame />, children: routeDefinitions }] : routeDefinitions,
{ basename, initialEntries: [`${basename === '/' ? '' : basename}${entry}`] })
Object.assign(window, { __agentStoreRouter: router })

const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Agent Store fixture root is missing.')
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

await initializeLocalization()
// The app's LocalizationProvider keeps the document's language in step; the
// fixture has none, so it stamps the language the browser's locale chose.
document.documentElement.lang = i18n.language
createRoot(root).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionProvider>
      <ApiClientProvider client={navigationJourney ? withModelAccountAnswers(fixtureClient) : fixtureClient}>
        <AgentIdentityProvider>
          <WhenSignedIn>
            {/* Above the routes, as in the app: a toast outlives the navigation that follows it. */}
            <ToastProvider>
              <RouterProvider router={router} />
            </ToastProvider>
          </WhenSignedIn>
        </AgentIdentityProvider>
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>,
)
