import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { MeResponseSchema } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { PropsWithChildren } from 'react'
import { BrowserRouter } from 'react-router-dom'

import { activateTeamContent } from '../../src/lib/team-content-context'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { requestUrl } from '../support/request-url'

export const viewerId = '88888888-8888-4888-8888-888888888888'
const boardPicker = new URLSearchParams(window.location.search).get('view') === 'board-source'
const me = MeResponseSchema.parse({
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
  context: {
    bootstrapMode: false, organizationId: '77777777-7777-4777-8777-777777777777',
    projectId: '22222222-2222-4222-8222-222222222222', teamId: '55555555-5555-4555-8555-555555555555',
  },
  session: { issuedAt: '2026-09-09T00:00:00.000Z', sessionId: 'app-connect-scope-e2e' },
  user: { displayName: boardPicker ? 'Fixture member' : 'Fixture owner', email: 'fixture@example.test',
    id: viewerId, roleIds: [boardPicker ? 'member' : 'owner'] },
})

// Admit only this document's synthetic team before the first dialog or toast
// mounts. The real session provider would also reconcile and persist sign-in.
activateTeamContent({ apiOrigin: location.origin, userId: viewerId,
  organizationId: me.context.organizationId, teamId: me.context.teamId })
const session = {
  me, sessionState: 'authenticated', startupSettled: true, token: null,
  readCurrentToken: () => null, readCurrentUserId: () => viewerId,
} as AuthSessionContextValue

const nativeFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const url = new URL(requestUrl(input), window.location.origin)
  if (!url.pathname.startsWith('/api/')) return nativeFetch(input, init)
  if (url.pathname === '/api/auth/me') return Response.json({ data: me })
  return Response.json({ data: [] })
}

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
type SessionProps = PropsWithChildren<{ client: ApiClient }>

export const FixtureSession = ({ children, client }: SessionProps) => (
  <QueryClientProvider client={queryClient}>
    <AuthSessionContext.Provider value={session}>
      <ApiClientProvider client={client}>
        <BrowserRouter><ToastProvider>{children}</ToastProvider></BrowserRouter>
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>
)
