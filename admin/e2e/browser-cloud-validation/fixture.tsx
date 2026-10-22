import { ApiClientProvider, type ApiClient, type CloudBrowserScope } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserNavigationControls } from '../../src/components/features/browser-cloud/BrowserNavigationControls'
import { CloudBrowserConnectionForm } from '../../src/components/features/browser-cloud/CloudBrowserConnectionForm'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

let writes = 0
const client = {
  delete: async () => ({}),
  get: async () => null,
  getPage: async () => ({ data: [], meta: { total: 0, hasMore: false } }),
  patch: async () => ({}),
  post: async () => { writes += 1; return { id: 'fixture-connection' } },
  postPage: async () => ({ data: [], meta: { total: 0, hasMore: false } }),
  put: async () => ({}),
} as unknown as ApiClient
const auth = {
  readCurrentToken: () => null,
  refreshAccessToken: async () => null,
} as unknown as AuthSessionContextValue
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
Object.assign(window, { __browserCloudFormFixture: { writes: () => writes } })
const Fixture = () => {
  const [address, setAddress] = useState('')
  const [navigations, setNavigations] = useState(0)
  const navigationProps = {
    address, canDrive: true, homePending: false,
    onAddressBlur: () => undefined, onAddressChange: setAddress, onAddressFocus: () => undefined,
    onBack: () => undefined, onForward: () => undefined, onHome: () => undefined,
    onNavigate: () => setNavigations((value) => value + 1), onReload: () => undefined,
    onSwitchTab: () => undefined, onViewport: () => undefined,
    presetId: 'laptop', tabs: [], viewport: { height: 800, width: 1280 }, viewportDisabled: false,
  }
  const scope: CloudBrowserScope = 'user'
  return <main className="min-h-screen bg-[var(--main)] p-6 text-[var(--tx)]">
    <section className="mb-8 max-w-2xl" data-testid="connection">
      <h1 className="text-lg font-semibold">Connect a browser account</h1>
      <CloudBrowserConnectionForm blurb="Connect a cloud browser for this account." connected={false} scope={scope} />
    </section>
    <section className="max-w-4xl" data-testid="navigation">
      <h1 className="mb-3 text-lg font-semibold">Control the browser</h1>
      <div className="flex flex-wrap items-center gap-2">
        <BrowserNavigationControls {...navigationProps} />
      </div>
      <output data-testid="navigation-count">{navigations}</output>
    </section>
  </main>
}
void initializeLocalization().then(() => createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionContext.Provider value={auth}>
      <ApiClientProvider client={client}><Fixture /></ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
))
