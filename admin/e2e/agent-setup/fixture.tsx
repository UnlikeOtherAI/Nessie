import { ApiClientProvider } from '@nessie/client-core'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

import { AgentsList } from '../../src/components/features/agents/AgentsList'

import { AgentSettingsTab } from '../../src/components/features/agents/page/AgentSettingsTab'
import { AgentAboutTab } from '../../src/components/features/agents/page/AgentAboutTab'
import { NewAgentFlow } from '../../src/components/features/agents/page/NewAgentFlow'
import { useAgentConfigForm } from '../../src/components/features/agents/page/useAgentConfigForm'
import { agentKeys } from '../../src/facades/agents/keys'
import { useAgentModelFunding } from '../../src/facades/agents/model-funding'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { AgentRecord } from '../../src/lib/api-client'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { ModelLevelsPage } from '../../src/pages/admin/ModelLevelsPage'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { ModelChoicesEditor } from '../../src/pages/admin/ModelChoicesPage'
import { SiteAgentsPage } from '../../src/pages/admin/SiteAgentsPage'
import { AGENT_ID } from './fixture-data'
import { client, installSession } from './fixture-server'
import '../../src/styles.css'

/**
 * Simple and Advanced agent setup in the real components over a stubbed API
 * (docs/plans/2026-10-05-agent-setup-modes.md).
 *
 * `?scenario=` picks the screen: `new` (New agent, with `&mode=` as the
 * address would carry it and `&pref=advanced` for a person who last used
 * Advanced), `settings` (an agent's Settings tab; `&current=custom` puts it on
 * a model that is no level, `&current=mixed` leaves one web tool off,
 * `&refuse=web` refuses the agent's writes, `&readonly=1` is a reader,
 * `&builtin=1` a built-in agent), `installation` (Advanced › Default model
 * levels; `&installation=empty` before anything is saved, `&super=0` for
 * somebody who is not the operator) and `organisation` (AI models' levels
 * under an installation; `&own=1` with a ladder of its own,
 * `&locked=installation` under the operator's lock, `&installation=empty`
 * with no installation ladder at all). `&levels=` picks the ladder
 * (`fixture-data.ts`); `&designer=no-credits` refuses the Design Assistant and
 * `&designer=slow` keeps it running until it is stopped.
 */

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'new'

installSession()

const SettingsForm = ({ agent, funding }: { agent: AgentRecord;
  funding?: ReturnType<typeof useAgentModelFunding>['data'] }) => {
  const builtIn = params.get('builtin') === '1'
  const reader = params.get('readonly') === '1'
  // As the agent page decides it: only the model is edited where the rest is not the viewer's.
  const modelOnly = builtIn || reader
  const form = useAgentConfigForm({ agent, coreDocuments: [], modelOnly, funding })
  return (
    <div className="flex h-screen min-h-0 flex-col">

      <div className="flex min-h-0 flex-1 flex-col" data-testid="agent-tab-settings">
        {params.get('tab') === 'about'
          ? <AgentAboutTab agent={agent} builtIn={builtIn} canEdit={!reader} form={form}
            onSelectTab={() => undefined} />
          : <AgentSettingsTab agent={agent} builtIn={builtIn} canEdit={!reader} form={form} />}
      </div>
    </div>
  )
}

/** The Settings tab over the stored agent, so a write that lands redraws it as the page would. */
const SettingsScenario = () => {
  const agent = useQuery({
    queryFn: () => client.get<AgentRecord>(`/api/agents/${AGENT_ID}`),
    // Under the agents' family root, so the update's own invalidation reaches it.
    queryKey: [...agentKeys.all, 'agent-setup-fixture', AGENT_ID],
  })
  const modelOnly = params.get('builtin') === '1' || params.get('readonly') === '1'
  const funding = useAgentModelFunding(AGENT_ID, agent.data?.teamId ?? undefined, Boolean(agent.data) && modelOnly)
  return agent.data && (!modelOnly || !funding.isPending)
    ? <SettingsForm agent={agent.data} funding={funding.data} /> : null
}

const framed = (body: ReactNode) => (
  <LocalBackProvider>
    <ToastProvider>
      <div data-ready="true" style={{ background: 'var(--main)', color: 'var(--tx)', minHeight: '100vh' }}>{body}</div>
    </ToastProvider>
  </LocalBackProvider>
)

const entry = (() => {
  switch (scenario) {
    case 'list': return `/admin/agents?scope=${params.get('scope') ?? 'shared'}`
    case 'settings': return `/admin/agents/${AGENT_ID}?tab=settings`
    case 'installation': return '/admin/advanced/model-levels'
    case 'organisation': return '/admin/models'
    default: return `/admin/agents/new${params.get('mode') ? `?mode=${params.get('mode')}` : ''}`
  }
})()

const router = createMemoryRouter([
  { element: framed(<div className="h-screen"><AgentsList /></div>), path: '/admin/agents' },
  { element: framed(<div className="h-screen"><SiteAgentsPage /></div>), path: '/admin/site-agents' },
  {
    element: framed(
      <div className="h-screen">
        <NewAgentFlow onBack={() => undefined} onCreated={() => undefined} />
      </div>,
    ),
    path: '/admin/agents/new',
  },
  { element: framed(<SettingsScenario />), path: '/admin/agents/:agentId' },
  { element: framed(<div className="h-screen"><ModelLevelsPage /></div>), path: '/admin/advanced/model-levels' },
  // The organisation's Simple choices, as the AI models page mounts them, over the fixture's stubbed settings.
  {
    element: framed(
      <div className="h-screen" data-testid="model-tiers-organization">
        <ModelChoicesEditor modelsScope={{ kind: 'organisation' }} scope={{ kind: 'organisation' }} scopeValue="organisation" />
      </div>,
    ),
    path: '/admin/models',
  },
  // A doorway followed out of the screen under test lands here, and says where it went.
  { element: framed(<p data-testid="left-to">left</p>), path: '*' },
], { initialEntries: [entry] })
Object.assign(window, { __agentSetupRouter: router })

/**
 * The screens mount once the session is in, as they do in the app. The Design
 * Assistant holds the content context it was mounted in, so a page that
 * mounted before sign-in settled would hold a retired one and send nothing.
 */
const SignedIn = ({ children }: { children: ReactNode }) =>
  useAuthSession().sessionState === 'authenticated' ? <>{children}</> : null

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionProvider>
      <ApiClientProvider client={client}>
        <SignedIn>
          <AgentIdentityProvider>
            <RouterProvider router={router} />
          </AgentIdentityProvider>
        </SignedIn>
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>,
)
