import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, useLocation } from 'react-router-dom'
import type { MeResponse } from '@nessie/schemas'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { COMPUTERS_PATH } from '../../src/navigation/computers'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { SiteAgentHostProvider } from '../../src/providers/SiteAgentHostProvider'
import { SiteAgentGlobalRail } from '../../src/components/shared/SiteAgentGlobalRail'
import { HelpRail, HelpRailLayout, HelpRailSection, useHelpRail } from '../../src/components/shared/HelpRail'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import '../../src/styles.css'

const identity = { apiOrigin: location.origin, userId: 'drawer-owner', organizationId: 'drawer-org', teamId: 'drawer-team' }
activateTeamContent(identity)
const session = { readCurrentAccountSlot: () => null,
  me: { context: { organizationId: identity.organizationId, teamId: identity.teamId },
    user: { id: identity.userId, roleIds: ['owner'] } } as MeResponse } as AuthSessionContextValue
const api = { get: async (path: string) => {
  if (path === '/api/site-agent/pilot') return { enabled: false }
  throw new Error(`Unexpected fixture read: ${path}`)
} } as unknown as ApiClient
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

const Page = () => {
  const location = useLocation()
  const page = location.pathname === COMPUTERS_PATH ? 'computers'
    : location.pathname === '/projects' ? 'projects' : 'agents'
  const title = page === 'agents' ? 'Agent designer' : page === 'computers' ? 'Computers' : 'Projects'
  const rail = useHelpRail(page)
  const body = <div className="flex min-h-0 flex-1 flex-col">
    <ScreenHeader title={title} />
    <nav className="flex gap-4 p-5" aria-label="Fixture pages">
      <Link to="/admin/agents/71000000-0000-4000-8000-000000000005?assistant=page">Agent designer</Link>
      <Link to={`${COMPUTERS_PATH}?assistant=help`}>Computers</Link>
      <Link to="/projects">Projects</Link>
    </nav>
  </div>
  if (page === 'projects') return body
  return <HelpRailLayout open={rail.open} wide={rail.wide} onOpen={() => rail.setOpen(true)}
    onClose={() => rail.setOpen(false)} rail={<HelpRail id="persistence-help" onClose={() => rail.setOpen(false)}
      assistant={page === 'agents' ? { label: 'Design Assistant',
        content: <textarea aria-label="Design request" /> } : undefined}>
      <HelpRailSection title={`${title} guidance`}>Guidance for this page.</HelpRailSection>
    </HelpRail>}>{body}</HelpRailLayout>
}

await initializeLocalization()
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={client}>
  <AuthSessionContext.Provider value={session}><ApiClientProvider client={api}><BrowserRouter>
    <SiteAgentHostProvider><main className="flex h-dvh"><SiteAgentGlobalRail><Page /></SiteAgentGlobalRail></main></SiteAgentHostProvider>
  </BrowserRouter></ApiClientProvider></AuthSessionContext.Provider>
</QueryClientProvider>)
