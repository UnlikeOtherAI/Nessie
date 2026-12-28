import { ApiClientError, ApiClientProvider, type ApiClient, type ApiResponseDataSchema } from '@nessie/client-core'
import { MeResponseSchema, type AppConnectionSummaryRecord, type AppDetailRecord } from '@nessie/schemas'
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

/** The real listing on a memory route. All account changes stay in this component. */
export const AppDetailFixture = ({ client, slug, rows }: {
  client: ApiClient; slug: string; rows: AppConnectionSummaryRecord[]
}) => {
  const params = new URLSearchParams(window.location.search)
  const failure = params.get('failAppRead')
  const variant = params.get('accounts')
  const entry = `/admin/apps/${slug}${variant ? '?tab=accounts' : params.has('connect') ? '?connect=true' : ''}`
  const reads = useRef<string[]>([])
  const deletions = useRef<string[]>([])
  const remaining = useRef(rows)
  useEffect(() => {
    Object.assign(window, {
      appDetailReads: reads.current,
      appDetailDeletes: deletions.current,
      refreshAppDetail: () => queryClient.refetchQueries({ queryKey: appKeys.detail(slug) }),
    })
  }, [slug])
  const detailClient: ApiClient = {
    ...client,
    delete: async <TData,>(path: string) => {
      deletions.current.push(path)
      const row = remaining.current.find(account => path === '/api/v1/integrations/app-connections/' + account.id)
      if (!variant || !row) throw new ApiClientError('Account missing', 'NOT_FOUND', 404)
      if (deletions.current.length === 2) throw new ApiClientError('Removal refused', 'CONFLICT', 409)
      remaining.current = remaining.current.filter(account => account !== row)
      return undefined as TData
    },
    get: async <TData,>(path: string, schema?: ApiResponseDataSchema<TData>, headers?: Record<string, string>) => {
      if (path === `/api/v1/integrations/apps/${slug}`) {
        reads.current.push(path)
        if (failure === '1' && reads.current.length === 1) throw new ApiClientError('Read refused', 'UNAVAILABLE', 503)
        if (failure === '404' || (failure === 'gone' && reads.current.length > 1)) {
          throw new ApiClientError('Missing app', 'NOT_FOUND', 404)
        }
        if (variant) {
          let connections = remaining.current
          if (reads.current.length === 2) {
            if (variant === 'stale') throw new ApiClientError('Read refused', 'UNAVAILABLE', 503)
            if (variant === 'restricted') connections = connections.map(row => ({ ...row, canDisconnect: false }))
            if (variant === 'replaced') connections = connections.map((row, index) => index === 0
              ? { ...row, id: '12345678-0000-4000-8000-000000000001', displayName: 'New account' } : row)
          }
          const listing = await client.get<AppDetailRecord>(path)
          return { ...listing, availableForNewConnections: false, connections, connectionCount: connections.length,
            state: connections.length ? 'connected' : 'available' } as TData
        }
      }
      return client.get<TData>(path, schema, headers)
    },
  }
  return <FixtureSession client={detailClient} entry={entry}>
    <div className="h-screen"><Routes>
      <Route path="/admin/apps/:slug" element={<AppDetailPage />} />
    </Routes></div>
  </FixtureSession>
}
