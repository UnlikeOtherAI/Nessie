import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Link, Outlet, RouterProvider, useLocation } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { SiteAgentHostProvider } from '../../src/providers/SiteAgentHostProvider'
import { SiteAgentGlobalRail } from '../../src/components/shared/SiteAgentGlobalRail'
import { HelpRail, HelpRailLayout, HelpRailSection, useHelpRail } from '../../src/components/shared/HelpRail'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { activateTeamContent, retireTeamContent } from '../../src/lib/team-content-context'

const publicId = '78000000-0000-4000-8000-000000000011'
const identity = { apiOrigin: location.origin, userId: '78000000-0000-4000-8000-000000000004',
  organizationId: '78000000-0000-4000-8000-000000000001', teamId: '78000000-0000-4000-8000-000000000003' }
activateTeamContent(identity)
Object.assign(window, { __siteAgentGlobalFixture: {
  switchTeam: (teamId: string) => { retireTeamContent(); activateTeamContent({ ...identity, teamId }) },
} })
const api = { get: async () => ({ enabled: true, canTeach: true, installationPublicId: publicId,
  apiOrigin: location.origin, frameOrigin: location.origin }) } as unknown as ApiClient
const Shell = () => <SiteAgentHostProvider><SiteAgentGlobalRail><Outlet /></SiteAgentGlobalRail></SiteAgentHostProvider>
const Page = () => {
  const route = useLocation()
  const [count, setCount] = useState(0)
  const [draft, setDraft] = useState('')
  const projects = route.pathname === '/projects'
  const nextQueue = new URLSearchParams(route.search)
  nextQueue.set('queue', 'later')
  useEffect(() => { document.title = projects ? 'Projects' : 'Site agents' }, [projects])
  const body = <div className="flex h-full min-h-0 w-full flex-col">
    <ScreenHeader title={projects ? 'Projects' : 'Site agents'} />
    <div className="admin-page-body grid flex-1 content-start gap-5 overflow-y-auto p-5">
      <p>{projects ? 'Manage the projects visible on this page.' : 'Install the browser agent on your site.'}</p>
      <Link className="admin-button admin-button-secondary w-fit" to={projects ? '/admin/site-agents' : '/projects'}>
        {projects ? 'Open site agents' : 'Open projects'}
      </Link>
      <button className="admin-button admin-button-secondary w-fit" onClick={() => setCount((current) => current + 1)}>
        Press counter
      </button><p data-testid="global-counter">{count}</p>
      <label>Draft name <input className="admin-input" aria-label="Draft name" value={draft}
        onChange={(event) => setDraft(event.target.value)} /></label>
      <p data-testid="global-draft">{draft}</p>
      <Link className="admin-button admin-button-secondary w-fit" to={`${route.pathname}?${nextQueue}`}>Show other queue</Link>
      <p data-testid="global-queue">{new URLSearchParams(route.search).get('queue') ?? 'inbox'}</p>
      <div hidden>Hidden previous page secret.</div>
    </div>
  </div>
  return body
}
const PageWithHelp = () => {
  const help = useHelpRail('global-fixture', undefined, false)
  return <HelpRailLayout onClose={() => help.setOpen(false)} open={help.open} wide={help.wide}
    rail={<HelpRail id="global-fixture-help" onClose={() => help.setOpen(false)}>
      <HelpRailSection title="Installing an agent">
        Copy the installation script to the registered site.
      </HelpRailSection>
    </HelpRail>}><Page /></HelpRailLayout>
}
const router = createBrowserRouter([{ element: <Shell />, children: [
  { path: '/admin/site-agents', element: <PageWithHelp /> }, { path: '/projects', element: <Page /> },
] }])
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ApiClientProvider client={api}>
      <LocalBackProvider><RouterProvider router={router} /></LocalBackProvider>
    </ApiClientProvider>
  </QueryClientProvider>,
)
