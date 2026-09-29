import { ApiClientProvider } from '@nessie/client-core'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

import { useCanEditAgent } from '../../src/components/features/agents/agent-edit-authority'
import { AgentAccessTab } from '../../src/components/features/agents/page/AgentAccessTab'
import { agentKeys } from '../../src/facades/agents/keys'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { AgentRecord } from '../../src/lib/api-client'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { NewSkillPage } from '../../src/pages/NewSkillPage'
import { SkillDetailPage } from '../../src/pages/SkillDetailPage'
import { SkillsPage } from '../../src/pages/SkillsPage'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { CURATED, OUTREACH, PA, RELEASE_NOTES, TRIAGE, WRITER } from './fixture-data'
import { client, installSession } from './fixture-server'
import '../../src/styles.css'

/**
 * The skills directory in the admin, over a stubbed API
 * (docs/standards/skills.md). The real Admin › Skills list, New skill, a
 * skill's page, and the real Access tab with its Skills section render; only
 * the transport is fake (`fixture-server.ts`), and every write lands on
 * `window.__skills.calls` for the runner to read.
 *
 * `?scenario=` picks the screen:
 * - `list` — `/admin/skills`; `&state=empty` for a directory with nothing in it.
 * - `new` — `/admin/skills/new`.
 * - `detail` — a skill's page; `&skill=curated|release-notes|triage`.
 * - `access` — an agent's Access tab; `&agent=writer` (team-owned),
 *   `outreach` (person-owned by Ondrej) or `pa` (the Personal Assistant).
 *
 * `&viewer=` is who is signed in (`fixture-data.ts` → `VIEWERS`).
 */

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'list'
installSession()

const AGENTS: Record<string, string> = { outreach: OUTREACH, pa: PA, writer: WRITER }
const SKILLS: Record<string, string> = { curated: CURATED, 'release-notes': RELEASE_NOTES, triage: TRIAGE }
const agentId = AGENTS[params.get('agent') ?? 'writer'] ?? WRITER
const skillId = SKILLS[params.get('skill') ?? 'release-notes'] ?? RELEASE_NOTES

/** The tab as the agent page mounts it: built-in and edit standing from the page's own rules. */
const AccessTab = ({ agent }: { agent: AgentRecord }) => {
  const canEdit = useCanEditAgent(agent)
  return (
    <div className="p-4 sm:p-6">
      <AgentAccessTab agent={agent} builtIn={agent.systemManaged === true} canEdit={canEdit} />
    </div>
  )
}

const AccessScenario = () => {
  const agent = useQuery({
    queryFn: () => client.get<AgentRecord>(`/api/agents/${agentId}`),
    queryKey: [...agentKeys.all, 'skills-fixture', agentId],
  })
  return agent.data ? <AccessTab agent={agent.data} /> : null
}

const framed = (body: ReactNode) => (
  <LocalBackProvider>
    <ToastProvider>
      <div data-ready="true" style={{ background: 'var(--main)', minHeight: '100vh' }}>{body}</div>
    </ToastProvider>
  </LocalBackProvider>
)

const entry = (() => {
  switch (scenario) {
    case 'new': return '/admin/skills/new'
    case 'detail': return `/admin/skills/${skillId}`
    case 'access': return `/admin/agents/${agentId}?tab=access`
    default: return `/admin/skills?source=${params.get('source') ?? 'all'}`
  }
})()

const router = createMemoryRouter([
  { element: framed(<div className="h-screen"><SkillsPage /></div>), path: '/admin/skills' },
  { element: framed(<div className="h-screen"><NewSkillPage /></div>), path: '/admin/skills/new' },
  { element: framed(<div className="h-screen"><SkillDetailPage /></div>), path: '/admin/skills/:skillId' },
  { element: framed(<AccessScenario />), path: '/admin/agents/:agentId' },
  // A doorway followed out of the screen under test lands here, and says where it went.
  { element: framed(<p data-testid="left-to">left</p>), path: '*' },
], { initialEntries: [entry] })
;(window as unknown as { __skillsRouter: typeof router }).__skillsRouter = router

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
