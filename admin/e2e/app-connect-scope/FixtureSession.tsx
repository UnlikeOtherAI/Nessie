import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { PropsWithChildren } from 'react'
import { BrowserRouter } from 'react-router-dom'

import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { useTeamContentContext } from '../../src/providers/useTeamContentContext'
import { requestUrl } from '../support/request-url'

export const viewerId = '88888888-8888-4888-8888-888888888888'
const boardPicker = new URLSearchParams(window.location.search).get('view') === 'board-source'
window.localStorage.setItem('nessie.admin.token', 'app-connect-scope-e2e')
const nativeFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const url = new URL(requestUrl(input), window.location.origin)
  if (!url.pathname.startsWith('/api/')) return nativeFetch(input, init)
  if (url.pathname === '/api/auth/me') return Response.json({ data: {
    auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
    context: { bootstrapMode: false, organizationId: '77777777-7777-4777-8777-777777777777', projectId: null, teamId: '55555555-5555-4555-8555-555555555555' },
    session: { issuedAt: '2026-09-09T00:00:00.000Z', sessionId: 'app-connect-scope-e2e' },
    user: { displayName: boardPicker ? 'Fixture member' : 'Fixture owner', email: 'fixture@example.test',
      id: viewerId, roleIds: [boardPicker ? 'member' : 'owner'], superAdmin: false },
  } })
  return Response.json({ data: [] })
}

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
type SessionProps = PropsWithChildren<{ client: ApiClient }>

// Like AdminShellEntry, mount the dialog and toast host only after /me admits
// the team. Both keep their initial content generation for their lifetime.
const TeamContent = ({ children, client }: SessionProps) => {
  const { sessionState } = useAuthSession()
  const { key, generation } = useTeamContentContext()
  if (sessionState !== 'authenticated' || !key) return null
  return <ApiClientProvider client={client} key={generation}>
    <BrowserRouter><ToastProvider>{children}</ToastProvider></BrowserRouter>
  </ApiClientProvider>
}

export const FixtureSession = (props: SessionProps) => (
  <QueryClientProvider client={queryClient}>
    <AuthSessionProvider><TeamContent {...props} /></AuthSessionProvider>
  </QueryClientProvider>
)
