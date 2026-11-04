import { RunTimingSection } from '../../src/components/features/usage/RunTimingSection'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { AgentLearningPane } from '../../src/components/features/agents/AgentLearningPane'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const timing = new URLSearchParams(window.location.search).get('variant') === 'timing'
const timingSession = { me: { user: { superAdmin: true, roleIds: [] } } } as unknown as AuthSessionContextValue
const timingRow = { runId: 'memory-proof', stages: { version: 1,
  triggerMessageAt: '2026-11-04T12:00:00Z', runCreatedMs: 100, runClaimedMs: 1000, setupDoneMs: 2000,
  deliveredMs: 5500, attempts: [{ purpose: 'main', lane: 'cloud', dispatchedMs: 2000, resultMs: 5000,
    memoryBudgetTokens: 480, promptTokensByAdapter: { conversation: 2000, prompt_system: 1000,
      memory_cards: 30, memory_procedures: 45, memory_thoughts: 100, memory_learned: 70,
      todo_facts: 170, admitted_checkpoint: 310 } }] } }
const agentId = '33333333-3333-4333-8333-333333333333'
const blocked = new URLSearchParams(window.location.search).get('blocked')
const connected = blocked === 'requires_trials'
const procedure = new URLSearchParams(window.location.search).get('variant') === 'procedure'
const id = `${procedure ? 'learned' : 'local'}.22222222-2222-4222-8222-222222222222`
let state: 'candidate' | 'active' | 'suspended' = 'candidate'
let currentId = id
let text = procedure ? [
  "<a id=\"applicability\"></a>",
  "## Applicability",
  "Use for a read-only check of a report in the knowledge base.",
  "",
  "<a id=\"inputs\"></a>",
  "## Inputs",
  "{pageId}: the report to check.",
  "",
  "<a id=\"preconditions\"></a>",
  "## Preconditions",
  "Confirm access to the current records.",
  "",
  "<a id=\"steps\"></a>",
  "## Steps",
  "1. Read the report with `kb_page_read({pageId})`.",
  "2. Check the totals in the returned content.",
  "",
  "<a id=\"completion-checks\"></a>",
  "## Completion checks",
  "The totals agree.",
  "",
  "<a id=\"recovery\"></a>",
  "## Recovery",
  "Stop if the report is unreadable or the totals disagree.",
  "",
  "<a id=\"evidence-and-limitations\"></a>",
  "## Evidence and limitations",
  "Observed on fictional reports only; check suitability for each new report.",
].join('\n')
  : 'At most three decisions, with uncertainty stated.'
let forgotten = false
const calls: string[] = []
const item = () => ({ revisionId: currentId, recordId: currentId, scope: 'personal', role: 'preference',
  state: procedure ? state : 'active', slot: null, otherAgent: false, text: procedure ? 'Prepare a checked report' : text,
  store: connected ? 'remember' : 'local', ...(procedure ? { role: 'procedure', learning: { applied: currentId === id ? 3 : 0, passed: currentId === id ? 2 : 0, failed: 0,
    canSetReliable: !blocked, reliableRefusal: blocked, lastAppliedRunId: 'successful-run',
    lastSuccessfulRunHref: '/channels/11111111-1111-4111-8111-111111111111',
    stateReason: state === 'active' ? 'marked_reliable' : state === 'suspended' ? 'marked_unreliable' : null } } : {}) })
const client = {
  get: async (path: string) => {
    calls.push(`GET ${path}`)
    if (path.includes('/timing')) return { runs: [timingRow] }
    if (path.endsWith('/memory')) return { canChange: true, enabled: connected, refusal: null,
      connection: { configured: connected, identityReady: connected, service: null } }
    if (path.includes('/memories?')) {
      const params = new URL(path, 'https://fixture.invalid').searchParams
      if (params.get('store') === 'learned') return { card: null, nextOffset: null, scope: params.get('scope'),
        retrieval: 'list', records: procedure && !connected && !forgotten && params.get('scope') !== 'shared' ? [item()] : [] }
      if (connected && (!params.get('store') || params.get('store') === 'remember')) {
        return { card: null, nextOffset: null, scope: params.get('scope'), retrieval: 'list',
          records: params.get('scope') !== 'shared' ? [item()] : [] }
      }
      if (params.get('store') !== 'local') throw new Error('Disconnected service must not be read')
      return { card: null, nextOffset: null, scope: params.get('scope'), retrieval: 'list',
        records: procedure || forgotten || params.get('scope') === 'shared' ? [] : [item()] }
    }
    if (path.endsWith(`/memories/${currentId}`)) return { ...item(), canEdit: blocked !== 'write_denied', canForget: blocked !== 'write_denied',
      createdAt: '2026-10-08T01:00:00Z', descriptor: text, markdown: text, correctionState: procedure ? 'draft' : 'active',
      sources: [{ count: 1, href: '/channels/11111111-1111-4111-8111-111111111111', kind: 'channel', label: 'Notes chat' }] }
    throw new Error(`Unexpected GET: ${path}`)
  },
  getPage: async (path: string) => ({ data: await client.get(path), meta: { nextCursor: null, prevCursor: null } }),
  put: async (path: string, payload: { reliable: boolean }) => {
    calls.push(`PUT ${path}`)
    if (!path.endsWith('/reliable')) throw new Error(`Unexpected PUT: ${path}`)
    state = payload.reliable ? 'active' : 'suspended'
    return { acknowledged: true }
  },
  post: async (path: string, payload: { markdown?: string }) => {
    calls.push(`POST ${path}`)
    if (path.endsWith('/revisions')) {
      text = payload.markdown ?? ''
      currentId = `${procedure ? 'learned' : 'local'}.44444444-4444-4444-8444-444444444444`
      state = 'candidate'
      return { revisionId: currentId, state: procedure ? 'draft' : 'active' }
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
        <h1 className="mb-5 text-xl">{timing ? 'Run details' : 'Notes agent'}</h1>
        {timing ? <AuthSessionContext.Provider value={timingSession}><RunTimingSection runId="memory-proof" /></AuthSessionContext.Provider>
          : <AgentLearningPane agentId={agentId} />}
      </main>
    </MemoryRouter></ApiClientProvider>
  </QueryClientProvider>,
))
