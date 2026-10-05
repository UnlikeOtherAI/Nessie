import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'

import { AppsCatalogue } from '../../src/components/features/apps/AppsCatalogue'
import { initializeLocalization } from '../../src/i18n/i18n'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { requestUrl } from '../support/request-url'
import { answerApps } from './fixture-apps'
import '../../src/styles.css'

/**
 * The Agent Store's screens over a stubbed API
 * (docs/plans/2026-10-05-agent-store/04-ui.md).
 *
 * The real components render; only the transport is fake. `?scenario=` picks
 * the screen. `apps` is the App Store's All apps tier, which shares its shelf,
 * grid and toolbar with the Agent Store and is photographed before and after
 * that extraction.
 */

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'apps'

const get = async (path: string): Promise<unknown> => {
  const url = new URL(path, location.origin)
  if (url.pathname === '/api/apps') return answerApps(url.searchParams)
  throw new Error(`The fixture has no answer for GET ${path}`)
}

const client = {
  delete: async () => ({ ok: true }),
  get,
  getPage: async (path: string) => ({ data: await get(path), meta: { hasMore: false } }),
  patch: async () => ({ ok: true }),
  post: async () => ({ ok: true }),
  put: async () => ({ ok: true }),
} as unknown as ApiClient

window.localStorage.setItem('nessie.admin.token', 'agent-store-e2e')
window.fetch = async (input) => {
  const url = new URL(requestUrl(input), window.location.origin)
  if (url.pathname === '/api/auth/me') {
    return Response.json({ data: {
      auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
      context: {
        bootstrapMode: false,
        organizationId: '70000000-0000-4000-8000-000000000001',
        projectId: null,
        teamId: '70000000-0000-4000-8000-000000000002',
      },
      session: { issuedAt: '2026-10-05T00:00:00.000Z', sessionId: 'agent-store-e2e' },
      user: {
        displayName: 'Fixture member',
        email: 'fixture@example.test',
        id: '70000000-0000-4000-8000-000000000003',
        roleIds: ['member'],
        superAdmin: false,
      },
    } })
  }
  return Response.json({ data: [] })
}

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

const Scenario = (): ReactNode => {
  if (scenario === 'apps') {
    return (
      <div className="flex h-screen flex-col" data-testid="apps-fixture-root">
        <AppsCatalogue onAddCustomApp={() => undefined} />
      </div>
    )
  }
  throw new Error(`Unknown scenario "${scenario}"`)
}

const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Agent Store fixture root is missing.')

await initializeLocalization()
createRoot(root).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionProvider>
      <ApiClientProvider client={client}>
        <BrowserRouter>
          <main className="min-h-screen bg-[color:var(--main)] text-[color:var(--tx)]">
            <Scenario />
          </main>
        </BrowserRouter>
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>,
)
