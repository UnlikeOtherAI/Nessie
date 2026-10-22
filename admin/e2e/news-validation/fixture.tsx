import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { NewsEditorDialog } from '../../src/components/features/announcements/NewsEditorDialog'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

let writes = 0
const client = {
  delete: async () => ({}),
  get: async () => null,
  getPage: async () => ({ data: [], meta: { total: 0, hasMore: false } }),
  patch: async () => ({}),
  post: async () => { writes += 1; return {} },
  postPage: async () => ({ data: [], meta: { total: 0, hasMore: false } }),
  put: async () => ({}),
} as unknown as ApiClient
const auth = {
  readCurrentToken: () => null,
  refreshAccessToken: async () => null,
} as unknown as AuthSessionContextValue
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
Object.assign(window, { __newsFixture: { writes: () => writes } })
const Fixture = () => {
  const [open, setOpen] = useState(true)
  return <main className="min-h-screen bg-[var(--main)] p-6 text-[var(--tx)]">
    <output data-testid="post-count">{writes}</output>
    {open ? <NewsEditorDialog article={null} onClose={() => setOpen(false)}
      onCreated={() => undefined} onDeleted={() => undefined} /> : null}
  </main>
}
void initializeLocalization().then(() => createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionContext.Provider value={auth}>
      <ApiClientProvider client={client}><Fixture /></ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
))
