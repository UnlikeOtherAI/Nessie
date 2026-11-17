import { initializeLocalization } from '../../src/i18n/i18n'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { AppSetupCardPresenter } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { AppSetupCardView } from '../../src/components/features/channels/AppSetupCard'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import '../../src/styles.css'
import { shellBootFixture } from '../navigation/shell-boot-fixture.mjs'
import type { MeResponse } from '@nessie/schemas'

/**
 * The app connection card for an app that signs in with its own client — Xero
 * — in each state of its ladder (docs/plans/2026-10-05-finance-agent/ui.md §5).
 *
 * The view is the product's own; the fixture hands it the viewer-scoped
 * presenter the server would, and records what each control would send.
 */

type Recorded = {
  client: Array<{ clientId: string; clientSecret: string }>
  connect: string[]
  resource: string[]
}

declare global {
  interface Window {
    __financeConnect: Recorded
  }
}
window.__financeConnect = { client: [], connect: [], resource: [] }

const XERO = '11111111-1111-4111-8111-111111111111'
const REDIRECT_URI = 'https://api.nessie.works/api/mcp/oauth/callback'

let serial = 0
const card = (overrides: Partial<AppSetupCardPresenter>): AppSetupCardPresenter => {
  serial += 1
  return {
    action: 'begin',
    agent: { id: '88888888-8888-4888-8888-888888888888', name: 'CFO' },
    candidates: [{
      authMethod: 'oauth2',
      capabilityCount: 10,
      catalogEntryId: XERO,
      displayName: 'Xero',
      iconUrl: null,
      shortDescription: 'Read your Xero books, prepare draft supplier bills and attach receipts.',
      trustLevel: 'nessie',
    }],
    detail: null,
    expiresAt: '2026-10-05T14:00:00.000Z',
    failureCode: null,
    requestId: `66666666-6666-4666-8666-${String(serial).padStart(12, '0')}`,
    scope: { label: 'Only you', scopeType: 'user' },
    selectedCatalogEntryId: XERO,
    status: 'offered',
    ...overrides,
  }
}

const cases: Array<[string, AppSetupCardPresenter]> = [
  ['connect-offered', card({})],
  ['connect-needs-client', card({ action: 'none', redirectUri: REDIRECT_URI, status: 'needs_client' })],
  ['connect-invalid-client', card({
    action: 'none', failureCode: 'oauth_invalid_client', redirectUri: REDIRECT_URI, status: 'needs_client',
  })],
  ['connect-redirect-mismatch', card({
    failureCode: 'oauth_redirect_mismatch', redirectUri: REDIRECT_URI, status: 'failed',
  })],
  ['connect-access-denied', card({ failureCode: 'oauth_access_denied', status: 'failed' })],
  ['connect-no-organisation', card({ failureCode: 'oauth_no_organisation', status: 'failed' })],
  ['connect-choose-organisation', card({
    action: 'none',
    resources: [
      { id: 'tenant-demo', label: 'Demo Company (UK)' },
      { id: 'tenant-real', label: 'Rafaj Ltd' },
    ],
    status: 'selecting_resources',
  })],
  ['connect-unknown-failure', card({ action: 'none', failureCode: 'probe_timeout', status: 'failed' })],
  ['connect-ready', card({ action: 'none', status: 'ready' })],
]

// The app's mark reads the session to fetch its icon, so the page is signed
// in the way the other connection-card fixtures are: a planted token and one
// answer for the session read.
window.localStorage.setItem('nessie.admin.token', 'finance-cards-connect')
// Every read here is the session read, and the shell starts from boot, which carries the same session.
const session = {
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
  context: {
    bootstrapMode: false, organizationId: '44444444-4444-4444-8444-444444444444',
    projectId: '44444444-4444-4444-8444-4444444444a1', teamId: '44444444-4444-4444-8444-4444444444a2',
  },
  session: { issuedAt: '2026-10-05T00:00:00.000Z', sessionId: 'finance-cards-connect' },
  user: {
    displayName: 'Ondrej Rafaj', email: 'fixture@example.test', id: '55555555-5555-4555-8555-555555555555',
    roleIds: ['member'], superAdmin: false,
  },
} as unknown as MeResponse
window.fetch = async (input) => Response.json({ data: new URL(input instanceof Request ? input.url : String(input),
  window.location.origin).pathname === '/api/shell/boot' ? shellBootFixture(session) : session })
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const apiClient = { get: async () => null, post: async () => ({ ok: true }) } as unknown as ApiClient

await initializeLocalization()

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}><AuthSessionProvider><ApiClientProvider client={apiClient}>
  <MemoryRouter initialEntries={['/channels/cfo']}>
    <div style={{ background: 'var(--bg)', minHeight: '100vh', padding: '16px' }}>
      <div style={{ display: 'grid', gap: '20px', maxWidth: '560px' }}>
        {cases.map(([name, presenter]) => (
          <div data-testid={name} key={name}>
            <AppSetupCardView
              card={presenter}
              onClient={(client) => window.__financeConnect.client.push(client)}
              onConnect={(catalogEntryId) => window.__financeConnect.connect.push(catalogEntryId)}
              onResource={(resourceId) => window.__financeConnect.resource.push(resourceId)}
              requestId={presenter.requestId}
              unavailable={false}
            />
          </div>
        ))}
      </div>
    </div>
  </MemoryRouter>
  </ApiClientProvider></AuthSessionProvider></QueryClientProvider>,
)
