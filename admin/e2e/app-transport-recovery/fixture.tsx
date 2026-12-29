import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import type { AppDetailRecord } from '@nessie/schemas'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { initReactI18next } from 'react-i18next'
import { BrowserRouter } from 'react-router-dom'

import { AppDetailTabs } from '../../src/components/features/apps/AppDetailTabs'
import i18n, { catalogBackend, localizationOptions } from '../../src/i18n/i18n'
import '../../src/styles.css'

const appId = '11111111-1111-4111-8111-111111111111'
const address = 'https://mcp.sentry.dev/mcp'
const params = new URLSearchParams(location.search)
const failure = params.get('fail')
const storageKey = `fixture-app-transport:${location.search}`
const calls: Array<{ path: string; body: unknown }> = []
const saved = (): 'http' | 'sse' => sessionStorage.getItem(storageKey) === 'http' ? 'http' : 'sse'
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })
let reads = 0
let writes = 0
let releaseWrite: (() => void) | undefined
let releaseRead: (() => void) | undefined
const entry = () => ({
  protocol: saved(),
  defaultTransportConfig: { transport: saved(), url: address, headers: { Authorization: '[redacted]' } },
})

const app: AppDetailRecord = {
  nessieApproved: false, madeByNessie: false, nessieApproval: null,
  agentsWithAccess: [], aliases: [], appSource: 'nessie', authMethod: 'oauth2',
  availableForNewConnections: true, canEditTransport: true, canLock: false, capabilities: { tools: [] }, categories: ['development'],
  connectionCount: 1, connections: [{
    canDisconnect: true, canReconnect: true, canRefreshCapabilities: true,
    displayName: 'Fixture owner', errorMessage: null, id: '22222222-2222-4222-8222-222222222222',
    lastConnectedAt: null, scopeId: '33333333-3333-4333-8333-333333333333',
    scopeType: 'user', status: 'error',
  }],
  displayName: 'Sentry fixture', distribution: 'remote', documentationUrl: null,
  featured: false, featuredOrder: null, iconUrl: null, id: appId, locked: false,
  lockScopes: [], locks: [], longDescription: null, managedByIntegration: false,
  name: 'sentry-fixture', primaryCategory: 'development', promptCount: null,
  repositoryUrl: null, resourceCount: null, setupSurface: null, shortDescription: '',
  slug: 'sentry-fixture', state: 'error', tags: [], toolCount: null,
  trustLevel: 'community', vendor: null, websiteUrl: null,
}

const client = {
  get: async (path: string) => {
    calls.push({ path, body: null })
    if (path !== `/api/v1/integrations/mcp/catalog/${appId}`) throw new Error(`Unexpected fixture GET: ${path}`)
    reads += 1
    if ((failure === 'read' && reads === 1) || (failure === 'refresh' && reads === 2)) {
      throw new Error('Fixture read refused')
    }
    const result = entry()
    if (params.has('hold') && reads === 2) await new Promise<void>(resolve => { releaseRead = resolve })
    return result
  },
  patch: async (path: string, body: unknown) => {
    calls.push({ path, body })
    if (path !== `/api/v1/integrations/mcp/catalog/${appId}/transport`) throw new Error(`Unexpected fixture PATCH: ${path}`)
    const request = body as { transport?: unknown }
    if (request.transport !== 'http' && request.transport !== 'sse') throw new Error('Invalid fixture transport')
    const write = ++writes
    if (params.has('hold') && write === 1) await new Promise<void>(resolve => { releaseWrite = resolve })
    if ((failure === 'save' && write === 1) || (failure === 'reverse' && write === 2)) {
      throw new Error('Fixture save refused')
    }
    sessionStorage.setItem(storageKey, request.transport)
    return entry()
  },
} as unknown as ApiClient

// Let the runner separate a successful Retry from its batched observer update.
const notifications: Array<() => void> = []
const fixture = {
  calls, address, saved,
  holdNotifications: () => notifyManager.setScheduler(callback => { notifications.push(callback) }),
  releaseNotifications: () => {
    notifyManager.setScheduler(callback => { window.setTimeout(callback, 0) })
    for (const callback of notifications.splice(0)) callback()
  },
  releaseWrite: () => releaseWrite?.(),
  releaseRead: () => releaseRead?.(),
  refreshHeld: () => Boolean(releaseRead),
  cached: () => [
    ...queryClient.getQueryCache().getAll().map(query => query.state.data),
    ...queryClient.getMutationCache().getAll().map(mutation => mutation.state.data),
  ],
}
declare global {
  interface Window { __appTransportFixture: typeof fixture }
}
window.__appTransportFixture = fixture

await i18n.use(catalogBackend).use(initReactI18next).init({
  ...localizationOptions('en-GB'), ns: ['apps', 'common'],
})
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Fixture root missing')
createRoot(root).render(
  <QueryClientProvider client={queryClient}>
    <ApiClientProvider client={client}><BrowserRouter>
      <main className="min-h-screen bg-[color:var(--bg)] p-8 text-[color:var(--tx)]">
        <div className="mx-auto max-w-3xl">
          <h1 className="mb-6 text-2xl font-semibold">Sentry fixture</h1>
          <AppDetailTabs
            activeTab="manage" app={app} onConnect={() => undefined} onReconnect={() => undefined}
            onSelectTab={() => undefined} removing={false} viewer={{ administers: false }}
          />
        </div>
      </main>
    </BrowserRouter></ApiClientProvider>
  </QueryClientProvider>,
)
