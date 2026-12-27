import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { MeResponseSchema } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { PropsWithChildren } from 'react'
import { BrowserRouter } from 'react-router-dom'

import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { installFixtureSession } from '../support/fixture-session'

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

const session = installFixtureSession(me)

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
