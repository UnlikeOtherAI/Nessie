import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { MeResponseSchema } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useRef, type PropsWithChildren } from 'react'
import { BrowserRouter, MemoryRouter, Route, Routes } from 'react-router-dom'

import { appKeys } from '../../src/facades/apps/keys'
import { AppDetailPage } from '../../src/pages/AppDetailPage'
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
type SessionProps = PropsWithChildren<{ client: ApiClient; entry?: string }>

export const FixtureSession = ({ children, client, entry }: SessionProps) => (
  <QueryClientProvider client={queryClient}>
    <AuthSessionContext.Provider value={session}>
      <ApiClientProvider client={client}>
        {entry ? <MemoryRouter initialEntries={[entry]}><ToastProvider>{children}</ToastProvider></MemoryRouter>
          : <BrowserRouter><ToastProvider>{children}</ToastProvider></BrowserRouter>}
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>
)

/** The real listing and Connect intent on a memory route, with read failures only. */
export const AppDetailFixture = ({ client, slug }: { client: ApiClient; slug: string }) => {
  const params = new URLSearchParams(window.location.search)
  const failure = params.get('failAppRead')
  const entry = `/admin/apps/${slug}${params.has('connect') ? '?connect=true' : ''}`
  const reads = useRef<string[]>([])
  useEffect(() => {
    Object.assign(window, {
      appDetailReads: reads.current,
      refreshAppDetail: () => queryClient.refetchQueries({ queryKey: appKeys.detail(slug) }),
    })
  }, [slug])
  const detailClient: ApiClient = {
    ...client,
    get: async (path, schema, headers) => {
      if (path === `/api/v1/integrations/apps/${slug}`) {
        reads.current.push(path)
        if (failure === '1' && reads.current.length === 1) throw new ApiClientError('Read refused', 'UNAVAILABLE', 503)
        if (failure === '404' || (failure === 'gone' && reads.current.length > 1)) {
          throw new ApiClientError('Missing app', 'NOT_FOUND', 404)
        }
      }
      return client.get(path, schema, headers)
    },
  }
  return <FixtureSession client={detailClient} entry={entry}>
    <div className="h-screen"><Routes>
      <Route path="/admin/apps/:slug" element={<AppDetailPage />} />
    </Routes></div>
  </FixtureSession>
}
