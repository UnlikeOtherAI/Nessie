import { initializeLocalization } from '../../src/i18n/i18n'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { BrowserRouter } from 'react-router-dom'
import { requestUrl } from '../support/request-url'
import { DevEnvironmentsSection } from '../../src/components/features/dev/machines/DevEnvironmentsSection'
import { DEV_T3_CATALOG_ID } from '@nessie/schemas'
import { NESSIE_APPS, nessieAppsPage } from './nessie-apps-fixture'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { LocalT3Sessions } from '../../src/components/features/executors/LocalT3Sessions'
import { AppsPage } from '../../src/pages/AppsPage'
import '../../src/styles.css'

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const params = new URLSearchParams(location.search)
const connectionId = '99999999-9999-4999-8999-999999999999'
const machines = ['Studio', 'Laptop'].slice(0, Number(params.get('machines') ?? 1)).map((label, i) => ({
  id: '22222222-2222-4222-8222-22222222222' + i, label,
  t3ConnectHost: label.toLowerCase() + '.t3coderelay.com',
}))
let enabled = false
let connected = false
let attempts = 0
const serverFields = {
  fieldsBeforeConnect: true,
  connectionFields: [{ key: 'instanceHost', kind: 'host' as const, pattern: '^.+$', example: 'dev.example.com', required: true }],
}
const apiClient = {
  put: async (path: string, body: { enabled: boolean }) => {
    if (path !== `/api/v1/executors/${connectionId}/t3-sessions`) throw new Error('Wrong computer')
    if (params.has('retry') && attempts++ === 0) throw new Error('Unavailable')
    enabled = body.enabled
  },
  post: async (path: string, body: { scopeType: string; connectionFields?: { instanceHost?: string } }) => {
    if (path !== '/api/v1/integrations/apps/t3-code/connect' || !body.connectionFields?.instanceHost || body.scopeType !== 'user') {
      throw new Error('Expected a personal T3 Code connection with a hostname')
    }
    if (params.has('retry') && attempts++ === 0) throw new Error('Unavailable')
    connected = true
    return { status: 'connected', connectionId, toolCount: 1 }
  },
  get: async (path: string) => {
    if (path.startsWith('/api/v1/executors/dev/machines/t3-sessions')) return [{
      executorId: connectionId, label: 'Studio', enabled, available: true,
      snapshot: enabled && !params.has('waiting') ? { environmentId: connectionId, more: false,
        rows: Array.from({ length: 12 }, (_, index) => ({ id: 'thread-' + index, title: 'Review search ' + (index + 1),
          updatedAt: '2026-12-13T11:10:00.000Z', running: index === 0 })) } : null,
    }]
    if (path === '/api/v1/executors/dev/machines/t3-connect') return machines
    if (path === '/api/v1/executors/dev/environments') return {
      environments: [], unregistered: connected ? [{ instanceId: connectionId, label: 'Studio' }] : [],
    }
    if (path === '/api/v1/integrations/apps/t3-code' || path === '/api/v1/integrations/apps/' + DEV_T3_CATALOG_ID) return {
      ...NESSIE_APPS.find(app => app.id === DEV_T3_CATALOG_ID), ...serverFields, availableForNewConnections: true,
      connections: connected ? [{ id: connectionId, status: 'connected' }] : [],
    }
    if (path.startsWith('/api/v1/integrations/apps')) {
      const page = nessieAppsPage(path + (path.includes('?') ? '&' : '?') + 'vouched=true')
      if (page) return { ...page,
        apps: page.apps.map(app => app.id === DEV_T3_CATALOG_ID ? { ...app, ...serverFields } : app) }
    }
    if (path === '/api/comms/providers') return { providers: [], slackPosting: false }
    return []
  },
} as unknown as ApiClient

const nativeFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const url = new URL(requestUrl(input), window.location.origin)
  if (!url.pathname.startsWith('/api/')) return nativeFetch(input, init)
  if (url.pathname === '/api/auth/me') return Response.json({ data: {
    auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
    context: { bootstrapMode: false, organizationId: '77777777-7777-4777-8777-777777777777', projectId: null, teamId: '77777777-7777-4777-8777-777777777777' },
    session: { issuedAt: '2026-09-09T00:00:00.000Z', sessionId: 'app-connect-scope-e2e' },
    user: { displayName: 'Fixture owner', email: 'fixture@example.test', id: '88888888-8888-4888-8888-888888888888', roleIds: ['owner'], superAdmin: false },
  } })
  return Response.json({ data: [] })
}

const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('App connection fixture root is missing.')

await initializeLocalization()
createRoot(root).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionProvider><ApiClientProvider client={apiClient}><BrowserRouter><ToastProvider>
      <main className="h-screen bg-[color:var(--bg)] text-[color:var(--tx)]">
        {params.has('sessions') ? <div className="p-5"><LocalT3Sessions executorId={connectionId} /></div>
          : params.has('dev') ? <div className="p-5"><DevEnvironmentsSection machines={[]} /></div> : <AppsPage />}
      </main>
    </ToastProvider></BrowserRouter></ApiClientProvider></AuthSessionProvider>
  </QueryClientProvider>,
)
