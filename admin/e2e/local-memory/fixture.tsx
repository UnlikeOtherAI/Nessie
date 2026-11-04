import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { AgentLearningPane } from '../../src/components/features/agents/AgentLearningPane'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const agentId = '33333333-3333-4333-8333-333333333333'
const id = 'local.22222222-2222-4222-8222-222222222222'
let currentId = id
let text = 'At most three decisions, with uncertainty stated.'
let forgotten = false
const calls: string[] = []
const item = () => ({ revisionId: currentId, recordId: currentId, scope: 'personal', role: 'preference',
  state: 'active', slot: null, otherAgent: false, text, store: 'local' })
const client = {
  get: async (path: string) => {
    calls.push(`GET ${path}`)
    if (path.endsWith('/memory')) return { canChange: true, enabled: false, refusal: null,
      connection: { configured: false, identityReady: false, service: null } }
    if (path.includes('/memories?')) {
      const params = new URL(path, 'https://fixture.invalid').searchParams
      if (params.get('store') === 'learned') return { card: null, nextOffset: null, scope: params.get('scope'),
        retrieval: 'list', records: [] }
      if (params.get('store') !== 'local') throw new Error('Disconnected service must not be read')
      return { card: null, nextOffset: null, scope: params.get('scope'), retrieval: 'list',
        records: forgotten || params.get('scope') === 'shared' ? [] : [item()] }
    }
    if (path.endsWith(`/memories/${currentId}`)) return { ...item(), canEdit: true, canForget: true,
      createdAt: '2026-10-08T01:00:00Z', descriptor: text, markdown: text, correctionState: 'active',
      sources: [{ count: 1, href: '/channels/11111111-1111-4111-8111-111111111111', kind: 'channel', label: 'Notes chat' }] }
    throw new Error(`Unexpected GET: ${path}`)
  },
  post: async (path: string, payload: { markdown?: string }) => {
    calls.push(`POST ${path}`)
    if (path.endsWith('/revisions')) {
      text = payload.markdown ?? ''
      currentId = 'local.44444444-4444-4444-8444-444444444444'
      return { revisionId: currentId, state: 'active' }
    }
    if (path.endsWith('/forget')) { forgotten = true; return { forgotten: true } }
    throw new Error(`Unexpected POST: ${path}`)
  },
} as unknown as ApiClient

declare global {
  interface Window { __localMemoryFixture: { calls: string[]; text: () => string; forgotten: () => boolean } }
}
window.__localMemoryFixture = { calls, text: () => text, forgotten: () => forgotten }
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Fixture root missing')
window.localStorage.setItem('nessie.language', new URLSearchParams(window.location.search).get('locale') ?? 'en-GB')
void initializeLocalization().then(() => createRoot(root).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ApiClientProvider client={client}><MemoryRouter>
      <main className="mx-auto min-h-screen max-w-5xl bg-[color:var(--main)] p-5 text-[color:var(--tx)]">
        <h1 className="mb-5 text-xl">Notes agent</h1><AgentLearningPane agentId={agentId} />
      </main>
    </MemoryRouter></ApiClientProvider>
  </QueryClientProvider>,
))
