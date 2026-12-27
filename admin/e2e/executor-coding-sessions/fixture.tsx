import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { HashRouter, Route, Routes } from 'react-router-dom'

import { ShellStateProvider } from '../../src/providers/ShellStateContext'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { TeamAvatar } from '../../src/components/shared/TeamAvatar'
import { Icon } from '../../src/components/primitives/icons'
import { ComputerDetailContent } from '../../src/pages/ComputerDetailPage'
import { ExecutorSessionPage } from '../../src/pages/ExecutorSessionPage'
import { ExecutorSessionsPage } from '../../src/pages/ExecutorSessionsPage'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import '../../src/styles.css'

await initializeLocalization()

/**
 * The coding sessions open on a machine, drawn by the real computer page on
 * its Sessions tab — the source catalog, with Close — over the real
 * facade hooks and API client. Every API answer is the runner's
 * (docs/executor-protocol/host-coding-sessions.md → "The executor page"), so
 * who may Close and which agent a reader may see are the API route tests'
 * decisions; here the pairing owner and another administrator differ only in
 * what `GET /api/v1/executors/:id/coding-sessions` answers them.
 */

const EXECUTOR_ID = '33333333-3333-4333-8333-333333333333'
// The detail resolver requires an admitted team before it reads the selected session.
activateTeamContent({
  apiOrigin: location.origin, userId: '11111111-1111-4111-8111-111111111111',
  organizationId: '22222222-2222-4222-8222-222222222222', teamId: '44444444-4444-4444-8444-444444444444',
})
const initialPath = new URLSearchParams(window.location.search).get('sessions') === '1'
  ? '/admin/computers/sessions' : `/admin/computers/${EXECUTOR_ID}?tab=sessions`
// Keep the fixture document served by Vite while exercising real browser history and reload.
if (!window.location.hash) window.history.replaceState(null, '', `${window.location.href}#${initialPath}`)

const client = createApiClient({ baseUrl: '', token: 'executor-coding-sessions-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
// The phone header budgets the team switcher as a flexible leading item.
// An unbounded text button beside Back and the machine icon can squeeze the h1 to zero.
const team = (
  <button aria-label="Example team" className="mobile-web-home-team" type="button">
    <TeamAvatar label="Example team" teamId={null} token={null} />
    <Icon name="chevronDown" size="lg" />
  </button>
)
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Executor coding sessions fixture root is missing.')
createRoot(root).render(
  <QueryClientProvider client={queries}>
    <ApiClientProvider client={client}>
      <HashRouter>
        <LocalBackProvider>
          <ShellStateProvider value={{ onCreateAgent: () => undefined, onCreateChannel: () => undefined,
            onSelectAgent: () => undefined, onLogout: () => undefined, openDrawer: () => undefined,
            controls: { team, account: <button type="button">Account menu</button> },
            shellItems: { items: [], handlers: {} }, rootItemsEnabled: false, teamLabel: '' }}>
          <PhoneNavigationProvider>
          <main className="h-screen bg-[color:var(--main)] text-[color:var(--tx)]">
            <Routes>
              <Route path="/admin/computers/:executorId" element={<ComputerDetailContent teamId={undefined}
                teamName="Team" viewerUserId="11111111-1111-4111-8111-111111111111" />} />
              <Route path="/admin/computers/:executorId/sessions/:sessionId" element={<ExecutorSessionPage />} />
              <Route path="/admin/computers/sessions" element={<ExecutorSessionsPage />} />
            </Routes>
          </main>
          </PhoneNavigationProvider>
          </ShellStateProvider>
        </LocalBackProvider>
      </HashRouter>
    </ApiClientProvider>
  </QueryClientProvider>,
)
