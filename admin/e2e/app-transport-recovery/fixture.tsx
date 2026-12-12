import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import type { AppDetailRecord } from '@nessie/schemas'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { BrowserRouter } from 'react-router-dom'

import { AppDetailTabs } from '../../src/components/features/apps/AppDetailTabs'
import '../../src/styles.css'

const appId = '11111111-1111-4111-8111-111111111111'
const address = 'https://mcp.sentry.dev/mcp'
const storageKey = 'fixture-app-transport'
const calls: Array<{ path: string; body: unknown }> = []
const saved = (): 'http' | 'sse' => sessionStorage.getItem(storageKey) === 'http' ? 'http' : 'sse'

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
    if (path === `/api/v1/integrations/mcp/catalog/${appId}`) return {
      protocol: saved(),
      defaultTransportConfig: {
        transport: saved(), url: address, headers: { Authorization: '[redacted]' },
      },
    }
    throw new Error(`Unexpected fixture GET: ${path}`)
  },
  patch: async (path: string, body: unknown) => {
    calls.push({ path, body })
    if (path !== `/api/v1/integrations/mcp/catalog/${appId}/transport`) throw new Error(`Unexpected fixture PATCH: ${path}`)
    const request = body as { transport?: unknown }
    if (request.transport !== 'http' && request.transport !== 'sse') throw new Error('Invalid fixture transport')
    sessionStorage.setItem(storageKey, request.transport)
    return { protocol: request.transport }
  },
} as unknown as ApiClient

declare global {
  interface Window { __appTransportFixture: { calls: typeof calls; address: string; saved: typeof saved } }
}
window.__appTransportFixture = { calls, address, saved }

const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Fixture root missing')
createRoot(root).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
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
