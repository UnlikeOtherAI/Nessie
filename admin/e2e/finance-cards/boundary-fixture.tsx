import { initializeLocalization } from '../../src/i18n/i18n'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { BoundaryNotice as BoundaryNoticeRecord } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { AgentMoneyBoundary } from '../../src/components/features/agents/page/AgentMoneyBoundary'
import { BoundaryNotice } from '../../src/components/features/channels/BoundaryNotice'
import type { AgentRecord } from '../../src/lib/api-client'
import '../../src/styles.css'

/**
 * The drafts-only boundary as a person meets it: the Money section of an
 * agent's Access tab, and the notice a refusal leaves in the conversation
 * (docs/plans/2026-10-05-finance-agent/ui.md §4).
 *
 * The stub records every write on `window.__financePuts`, so the runner can
 * assert that turning the boundary on sends exactly one body and that nothing
 * on the page can send another.
 */

declare global {
  interface Window {
    __financePuts: Array<{ body: unknown; path: string }>
  }
}
window.__financePuts = []

const SET_EVENT = 'finance-boundary-set'

const agent = (id: string, name: string, financialBoundary: 'none' | 'drafts_only'): AgentRecord =>
  ({ financialBoundary, id, name }) as unknown as AgentRecord

const CONFINED_ID = '88888888-8888-4888-8888-000000000001'
const OPEN_ID = '88888888-8888-4888-8888-000000000002'
const READ_ONLY_ID = '88888888-8888-4888-8888-000000000003'
const FAILING_ID = '88888888-8888-4888-8888-000000000004'

const client = {
  delete: async () => ({ ok: true }),
  get: async () => null,
  patch: async () => ({ ok: true }),
  post: async () => ({ ok: true }),
  put: async (path: string, body: unknown) => {
    window.__financePuts.push({ body, path })
    const match = /^\/api\/agents\/([^/]+)\/financial-boundary$/.exec(path)
    const agentId = match?.[1] ?? ''
    if (agentId === FAILING_ID) throw new Error('refused')
    window.dispatchEvent(new CustomEvent(SET_EVENT, { detail: agentId }))
    return { financialBoundary: 'drafts_only', id: agentId }
  },
} as unknown as ApiClient

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

await initializeLocalization()

const notice = (reason: BoundaryNoticeRecord['reason'], target: string): Record<string, unknown> => ({
  boundaryNotice: { agentName: 'CFO', boundary: 'drafts_only', reason, schemaVersion: 1, target },
})

const Page = () => {
  // What the page would re-read after the write: the agent, now drafts only.
  const [confined, setConfined] = useState<string[]>([CONFINED_ID])
  useEffect(() => {
    const onSet = (event: Event) => setConfined((current) => [...current, (event as CustomEvent<string>).detail])
    window.addEventListener(SET_EVENT, onSet)
    return () => window.removeEventListener(SET_EVENT, onSet)
  }, [])
  const boundaryOf = (id: string) => (confined.includes(id) ? 'drafts_only' : 'none')

  return (
    <div style={{ background: 'var(--bg)', minHeight: '100vh', padding: '16px' }}>
      <div style={{ display: 'grid', gap: '28px', maxWidth: '640px' }}>
        <div data-testid="money-confined">
          <AgentMoneyBoundary agent={agent(CONFINED_ID, 'CFO', boundaryOf(CONFINED_ID))} canTurnOn={false} />
        </div>
        <div data-testid="money-open">
          <AgentMoneyBoundary agent={agent(OPEN_ID, 'Ledger Clerk', boundaryOf(OPEN_ID))} canTurnOn />
        </div>
        <div data-testid="money-read-only">
          <AgentMoneyBoundary agent={agent(READ_ONLY_ID, 'Researcher', boundaryOf(READ_ONLY_ID))} canTurnOn={false} />
        </div>
        <div data-testid="money-failing">
          <AgentMoneyBoundary agent={agent(FAILING_ID, 'Bookkeeper', boundaryOf(FAILING_ID))} canTurnOn />
        </div>
        <div style={{ display: 'grid', gap: '4px', maxWidth: '520px' }}>
          <div data-testid="notice-payment-page"><BoundaryNotice metadata={notice('payment_page', 'www.amazon.co.uk')} /></div>
          <div data-testid="notice-blocked-site"><BoundaryNotice metadata={notice('blocked_site', 'go.xero.com')} /></div>
          <div data-testid="notice-write-tool"><BoundaryNotice metadata={notice('write_tool', 'Stripe · Create refund')} /></div>
          <div data-testid="notice-write-request"><BoundaryNotice metadata={notice('write_request', 'api.example-bank.com')} /></div>
          <div data-testid="notice-risky-action"><BoundaryNotice metadata={notice('risky_action', 'www.screwfix.com')} /></div>
          <div data-testid="notice-none"><BoundaryNotice metadata={{ somethingElse: true }} /></div>
        </div>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <ApiClientProvider client={client}>
      <MemoryRouter initialEntries={['/agents/cfo/access']}>
        <Page />
      </MemoryRouter>
    </ApiClientProvider>
  </QueryClientProvider>,
)
