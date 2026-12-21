import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom'

import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { useTrackLocationKey } from '../../src/navigation/redirect'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import '../../src/styles.css'
import { CASES, ME } from './fixture-data'
import { Conversation } from './fixture-conversation'

/**
 * Steering a working run, on screen: the real feed, bubble, reply panel,
 * thought-process dialog and composers over the real API client, with the
 * runner (`run.mjs`) answering `/api/**` and driving the live runs through
 * `window.__steeringFixture`. `?case=` picks the room — `dm`, `dm-thread`,
 * `dm-ended` (no run working: finished runs reopened from what they posted)
 * or `shared`.
 */

const TOKEN = 'thought-steering-fixture'
const search = new URLSearchParams(window.location.search)
const caseName = search.get('case') ?? 'dm'
const fixture = CASES[caseName]
if (!fixture) throw new Error(`No steering fixture case "${caseName}".`)

const session = {
  me: {
    auth: { providerType: 'local' },
    context: { organizationId: '70000000-0000-4000-8000-000000000020', teamId: '70000000-0000-4000-8000-000000000024' },
    session: { sessionId: '70000000-0000-4000-8000-000000000021' },
    user: { displayName: 'Ondřej Rafaj', email: 'ondrej@example.test', id: ME, preferences: {}, roleIds: ['member'] },
  },
  sessionState: 'authenticated',
  token: TOKEN,
} as unknown as AuthSessionContextValue

const Frame = () => {
  useTrackLocationKey()
  return (
    <LocalBackProvider>
      <ToastProvider><Outlet /></ToastProvider>
    </LocalBackProvider>
  )
}

// As in the app's router: the conversation stays mounted while its child
// routes — the thread on screen, a reply panel over it — come and go.
const router = createMemoryRouter([{
  children: [{
    children: [
      { path: ':channelId' },
      { path: ':channelId/threads/:threadId/replies/:rootMessageId' },
      { path: ':channelId/threads/:threadId' },
    ],
    element: <Conversation fixture={fixture} />,
    path: '/channels',
  }],
  element: <Frame />,
}], { initialEntries: [`/channels/${fixture.channel.id}/threads/${fixture.threadId}`] })

const queries = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } })

await initializeLocalization()
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Thought steering fixture root is missing.')
createRoot(root).render(
  <AuthSessionContext.Provider value={session}>
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={createApiClient({ baseUrl: '', token: TOKEN })}>
        <AgentIdentityProvider><RouterProvider router={router} /></AgentIdentityProvider>
      </ApiClientProvider>
    </QueryClientProvider>
  </AuthSessionContext.Provider>,
)
