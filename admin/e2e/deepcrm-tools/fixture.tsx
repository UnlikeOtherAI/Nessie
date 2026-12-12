import { ApiClientProvider } from '@nessie/client-core'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

import { useCanEditAgent } from '../../src/components/features/agents/agent-edit-authority'
import { AgentAccessTab } from '../../src/components/features/agents/page/AgentAccessTab'
import { ApprovalGate } from '../../src/components/features/channels/ApprovalGate'
import { ThoughtProcessDialog } from '../../src/components/features/channels/ThoughtProcessDialog'
import { agentKeys } from '../../src/facades/agents/keys'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { AgentRecord } from '../../src/lib/api-client'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AppDetailPage } from '../../src/pages/AppDetailPage'
import { CommsCrmSettingsPage } from '../../src/pages/comms/CommsCrmSettingsPage'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { AGENT, APPROVAL_CASES, OUTREACH_AGENT, PA } from './fixture-data'
import { client, installSession } from './fixture-server'
import { THOUGHT_LINES, THOUGHT_RUN, THOUGHT_THREAD } from './fixture-thought'
import '../../src/styles.css'

/**
 * DeepCRM's agent tools in the admin, over a stubbed API
 * (docs/plans/2026-09-28-deepcrm-agent-tools/waves-and-verification.md, cases
 * 38–46). The real `AgentAccessTab` (and its `ToolPicker` and
 * `AgentAvailableTools` save path), the real `AppDetailPage` with its DeepCRM
 * hero and tabs, the real `CommsCrmSettingsPage` and the real `ApprovalGate`
 * render; only the transport is fake (`fixture-server.ts`), and every write
 * lands on `window.__deepCrmTools.calls` for the runner to read.
 *
 * `?scenario=` picks the screen:
 * - `access` — an agent's Access tab; `&agent=shared` (the team-owned Sales
 *   Assistant), `outreach` (person-owned by Ondrej: read-only to others) or
 *   `pa` (the Personal Assistant); `&teams=` 0, 1 or 2 teams with DeepCRM.
 * - `app` — `/admin/apps/deep-crm`, `&tab=about|agents`.
 * - `crm-settings` — Clients › CRM settings with DeepCRM saved for Sales.
 * - `approvals` — every DeepCRM approval card, pending and decided.
 * - `thought` — the thought-process dialog of a finished DeepCRM run (case 47).
 *
 * `&viewer=` is who is signed in (`fixture-data.ts` → `VIEWERS`) and `&state=`
 * the team's DeepCRM verdict on the products list.
 *
 * The shell mounts its realtime handlers once, in `AdminShellLayout`; this
 * fixture has no shell, so it mounts every `use…Events` hook the integrations
 * facades export — the same set — so an `integration.product.updated` frame on
 * the stream reaches whatever the admin handles it with (case 46).
 */

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'access'
installSession()

type EventsHook = () => void
const realtimeHooks: EventsHook[] = Object.values(import.meta.glob<Record<string, unknown>>(
  ['../../src/facades/integrations/*.ts', '../../src/facades/deep-crm/**/*.ts'],
  { eager: true },
)).flatMap((module) => Object.entries(module)
  .filter(([name, value]) => /^use\w*(Events|Realtime)$/.test(name) && typeof value === 'function'
    && (value as EventsHook).length === 0)
  .map(([, value]) => value as EventsHook))
;(window as unknown as { __deepCrmRealtimeHooks: number }).__deepCrmRealtimeHooks = realtimeHooks.length

const ShellRealtime = () => {
  for (const hook of realtimeHooks) hook()
  return null
}

const AGENTS: Record<string, string> = { outreach: OUTREACH_AGENT, pa: PA, shared: AGENT }
const agentId = AGENTS[params.get('agent') ?? 'shared'] ?? AGENT

/** The tab as the agent page mounts it: built-in and edit standing from the page's own rules. */
const AccessTab = ({ agent }: { agent: AgentRecord }) => {
  const canEdit = useCanEditAgent(agent)
  return (
    <div className="p-4 sm:p-6">
      <AgentAccessTab agent={agent} builtIn={agent.systemManaged === true} canEdit={canEdit} />
    </div>
  )
}

/** The agent as the page reads it, so a save that moves its policy is read back. */
const AccessScenario = () => {
  const agent = useQuery({
    queryFn: () => client.get<AgentRecord>(`/api/v1/agents/${agentId}`),
    queryKey: [...agentKeys.all, 'deepcrm-fixture', agentId],
  })
  return agent.data ? <AccessTab agent={agent.data} /> : null
}

const ApprovalsScenario = () => (
  <div className="grid gap-2 p-4 sm:p-6">
    {APPROVAL_CASES.map((entry) => (
      <div data-case={entry.name} key={entry.id}>
        <ApprovalGate
          metadata={{
            approvalGate: {
              action: 'deepcrm.tool.continue', approvalId: entry.id, status: entry.status,
              toolName: entry.deepCrm.tool,
            },
          }}
        />
      </div>
    ))}
  </div>
)

/** The dialog as a thinking bubble opens it, over the run's full log (`fixture-thought.ts`). */
const ThoughtScenario = () => (
  <ThoughtProcessDialog
    agent={{ id: AGENT, name: 'Sales Assistant', role: 'Sales' }}
    agentName="Sales Assistant"
    entry={{ agentId: AGENT, content: '', rootMessageId: null, runId: THOUGHT_RUN, thinking: THOUGHT_LINES }}
    onClose={() => undefined}
    streaming={false}
    threadId={THOUGHT_THREAD}
    token="deepcrm-tools-e2e"
  />
)

const framed = (body: ReactNode) => (
  <LocalBackProvider>
    <ToastProvider>
      <ShellRealtime />
      <div data-ready="true" style={{ background: 'var(--main)', minHeight: '100vh' }}>{body}</div>
    </ToastProvider>
  </LocalBackProvider>
)

const entry = (() => {
  switch (scenario) {
    case 'app': return `/admin/apps/deep-crm?tab=${params.get('tab') ?? 'about'}${
      params.get('connect') === 'true' ? '&connect=true' : ''}`
    case 'crm-settings': return '/comms/crm-settings'
    case 'approvals': return '/channels/sales'
    case 'thought': return '/channels/sales/thought'
    default: return `/admin/agents/${agentId}?tab=access`
  }
})()

const router = createMemoryRouter([
  { element: framed(<div className="h-screen"><AppDetailPage /></div>), path: '/admin/apps/:slug' },
  { element: framed(<div className="h-screen"><CommsCrmSettingsPage /></div>), path: '/comms/crm-settings' },
  { element: framed(<ApprovalsScenario />), path: '/channels/sales' },
  { element: framed(<ThoughtScenario />), path: '/channels/sales/thought' },
  { element: framed(<AccessScenario />), path: '/admin/agents/:agentId' },
  // A doorway followed out of the screen under test lands here, and says where it went.
  { element: framed(<p data-testid="left-to">left</p>), path: '*' },
], { initialEntries: [entry] })
;(window as unknown as { __deepCrmRouter: typeof router }).__deepCrmRouter = router

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionProvider>
      <ApiClientProvider client={client}>
        <AgentIdentityProvider>
          <RouterProvider router={router} />
        </AgentIdentityProvider>
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>,
)
