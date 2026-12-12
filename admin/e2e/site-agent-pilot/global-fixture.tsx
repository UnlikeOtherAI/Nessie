import { ApiClientProvider, createApiClient, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Link, Outlet, RouterProvider, useLocation } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
import { useTranslation } from 'react-i18next'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { SiteAgentHostProvider } from '../../src/providers/SiteAgentHostProvider'
import { SiteAgentGlobalRail } from '../../src/components/shared/SiteAgentGlobalRail'
import { ChannelConversationComposePage } from '../../src/pages/ChannelConversationComposePage'
import { HelpRail, HelpRailLayout, HelpRailSection, useHelpRail } from '../../src/components/shared/HelpRail'
import { Dialog } from '../../src/components/shared/Dialog'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { FinanceHelpLayout } from '../../src/components/features/finance/FinanceHelpLayout'
import { activateTeamContent, retireTeamContent } from '../../src/lib/team-content-context'
import type { MeResponse } from '@nessie/schemas'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { NewSiteAgentPage, SiteAgentDetailPage, SiteAgentsPage } from '../../src/pages/admin/SiteAgentsPage'
import { MembersRosterPanel } from '../../src/components/features/settings/MembersRosterPanel'
import type { SiteAgentInstallation } from '../../src/facades/site-agents/hooks'

const publicId = '78000000-0000-4000-8000-000000000011'
const identity = { apiOrigin: location.origin, userId: '78000000-0000-4000-8000-000000000004',
  organizationId: '78000000-0000-4000-8000-000000000001', teamId: '78000000-0000-4000-8000-000000000003' }
activateTeamContent(identity)
const hostSessionEvents = new EventTarget()
Object.assign(window, { __siteAgentGlobalFixture: {
  renewSession: () => hostSessionEvents.dispatchEvent(new Event('renew')),
  switchTeam: (teamId: string) => { retireTeamContent(); activateTeamContent({ ...identity, teamId }) },
} })
const record: SiteAgentInstallation = { id: '78000000-0000-4000-8000-000000000021', teamId: identity.teamId,
  agentId: '78000000-0000-4000-8000-000000000022', publicId, name: 'Journey product',
  frontendOrigin: 'https://journey.example.test', instructions: '', state: 'draft', conversationEnabled: false, createdAt: '2026-10-21T00:00:00Z' }
const writes: string[] = []
Object.assign(window, { __siteAgentJourneyFixture: { record, writes } })
const invited: { email: string; name?: string }[] = []
Object.assign(window, { __siteAgentInviteFixture: { invited } })
const page = (items: unknown[], permissions: unknown) => ({ data: { items, permissions },
  meta: { hasMore: false, limit: 25, total: items.length } })
const hostPost = createApiClient({ baseUrl: location.origin, token: 'fixture-grant-source-token' }).post
const api = { get: async (path: string) => {
  if (path === '/api/site-agent/pilot' && new URLSearchParams(location.search).has('fixturePilot')) {
    const response = await fetch('/__site-agent-fixture/pilot')
    if (!response.ok || response.headers.has('x-fixture-admission-failed')) {
      throw new Error('Fixture pilot admission failed')
    }
    return response.json()
  }
  if (path === '/api/v1/identity/users') return [{ id: identity.userId, displayName: 'Fixture owner',
    email: 'owner@example.test', role: 'owner', roleIds: ['owner'] }]
  if (path === '/api/v1/agents?scope=all') return []
  if (path === '/api/v1/comms/site-agents') return [record]
  if (path === `/api/v1/comms/site-agents/${record.id}`) return { ...record }
  if (path === '/api/site-agent/pilot') return { enabled: true, canTeach: true, installationPublicId: publicId,
    apiOrigin: location.origin, frameOrigin: location.origin }
  throw new Error(`Unexpected fixture read: ${path}`)
}, getPage: async (path: string) => {
  if (path.startsWith('/api/v1/identity/people?')) return page([], { addMember: true,
    changeMemberRole: true, removeMember: true, deactivateMember: true, reactivateMember: true,
    viewMemberEmail: true, teamRoleOptions: ['admin', 'member'], orgRoleOptions: ['admin', 'member'] })
  if (path.startsWith('/api/v1/identity/team/invitations?')) return page(invited.map((entry, index) => ({
    inviteId: `invite-${index}`, email: entry.email, name: entry.name, status: 'pending',
    team: { id: identity.teamId, name: 'Journey team' },
  })), { addMember: true, viewPendingInvitations: true })
  throw new Error(`Unexpected fixture page read: ${path}`)
}, post: async (path: string, input: { email: string; name?: string }) => {
  if (path.startsWith('/api/v1/identity/team/invitations?')) {
    writes.push(`POST ${path}`)
    invited.push(input)
    return { ok: true, invitedTeamIds: [identity.teamId], failedTeamIds: [] }
  }
  return hostPost(path, input)
}, patch: async (path: string, input: Partial<SiteAgentInstallation>) => {
  if (path !== `/api/v1/comms/site-agents/${record.id}`) throw new Error('Unexpected fixture write')
  writes.push(`PATCH ${path}`)
  Object.assign(record, input)
  return { ...record }
} } as unknown as ApiClient
const session = { readCurrentAccountSlot: () => null,
  me: { auth: { providerId: 'uoa', providerType: 'local-bootstrap' },
    context: { organizationId: identity.organizationId, teamId: identity.teamId },
    user: { id: identity.userId, roleIds: ['owner'] } } as MeResponse } as AuthSessionContextValue
const Shell = () => <PhoneNavigationProvider><SiteAgentHostProvider><SiteAgentGlobalRail>
  <Outlet />
</SiteAgentGlobalRail></SiteAgentHostProvider></PhoneNavigationProvider>
const Page = () => {
  const route = useLocation()
  const [count, setCount] = useState(0)
  const [draft, setDraft] = useState('')
  const [review, setReview] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const projects = route.pathname === '/projects'
  const admin = route.pathname === '/admin'
  const nextQueue = new URLSearchParams(route.search)
  nextQueue.set('queue', 'later')
  useEffect(() => { document.title = projects ? 'Projects' : admin ? 'Admin' : 'Site agents' }, [admin, projects])
  const body = <div className="flex h-full min-h-0 w-full flex-col">
    <ScreenHeader title={projects ? 'Projects' : admin ? 'Admin' : 'Site agents'} />
    <div className="admin-page-body grid flex-1 content-start gap-5 overflow-y-auto p-5">
      <p>{projects ? 'Manage the projects visible on this page.' : admin
        ? 'Choose an area to manage.' : 'Install the browser agent on your site.'}</p>
      <Link className="admin-button admin-button-secondary w-fit" to={projects ? '/admin' : admin
        ? '/admin/people' : '/projects'}>
        {projects ? 'Open admin' : admin ? 'Open People' : 'Open projects'}
      </Link>
      <button className="admin-button admin-button-secondary w-fit" onClick={() => setCount((current) => current + 1)}>
        Press counter
      </button><p data-testid="global-counter">{count}</p>
      <button type="button" className="admin-button w-fit" onClick={() => setReview(true)}>Open sample review</button>
      <label>Draft name <input className="admin-input" aria-label="Draft name" value={draft}
        onChange={(event) => setDraft(event.target.value)} /></label>
      <p data-testid="global-draft">{draft}</p>
      <Link className="admin-button admin-button-secondary w-fit" to={`${route.pathname}?${nextQueue}`}>Show other queue</Link>
      <p data-testid="global-queue">{new URLSearchParams(route.search).get('queue') ?? 'inbox'}</p>
      <div hidden>Hidden previous page secret.</div>
    </div>
  </div>
  return <>{body}<Dialog open={review} onClose={() => setReview(false)} title="Sample review" size="lg">
    <ScreenHeader title="Review details" />
    <label>Review note <input className="admin-input" aria-label="Review note" /></label>
    <button type="button" className="admin-button" onClick={() => setConfirm(true)}>Open nested confirmation</button>
  </Dialog>
  <Dialog open={confirm} blocking onClose={() => setConfirm(false)} title="Sample confirmation">
    <button type="button" className="admin-button" onClick={() => setConfirm(false)}>Return to review</button>
  </Dialog></>
}
const FixtureLanguage = () => {
  const { i18n } = useTranslation()
  return <label>App language <select aria-label="App language" value={i18n.language} onChange={(event) => {
    const language = event.target.value
    void i18n.changeLanguage(language).then(() => { document.documentElement.lang = language })
  }}>{['en-GB', 'cs', 'de', 'fr', 'it', 'es', 'en-US'].map((language) =>
      <option key={language} value={language}>{language}</option>)}</select></label>
}
const PageWithHelp = () => {
  const help = useHelpRail('global-fixture', undefined, false)
  const location = useLocation()
  const actualList = new URLSearchParams(location.search).has('fixtureList')
  return <HelpRailLayout
      onOpen={() => help.setOpen(true)} onClose={() => help.setOpen(false)} open={help.open} wide={help.wide}
    rail={<HelpRail id="global-fixture-help" onClose={() => help.setOpen(false)}>
      <HelpRailSection title="Installing an agent">
        Copy the installation script to the registered site.
      </HelpRailSection>
    </HelpRail>}>
      {new URLSearchParams(location.search).has('fixtureLocale') ? <FixtureLanguage /> : null}
      {actualList ? <SiteAgentsPage /> : <Page />}
    </HelpRailLayout>
}
const FinancePreparationFixture = () => {
  const title = 'Prepared invoice FINANCE-FIXTURE-123'
  useEffect(() => { document.title = title }, [title])
  return <FinanceHelpLayout screenId="fixture-preparation" help={<p>Review the prepared document before issuing it.</p>}>
    <ScreenHeader title={title} actions={[{ id: 'finalize-fixture', label: 'Finalize fixture invoice',
      priority: 10, primary: true, onSelect: () => undefined }]} />
    <div className="admin-page-body p-5" data-nessie-private>
      <p>Fixture balance 123.45 GBP</p>
    </div>
    <nav data-nessie-finance-navigation><Link to="/finance">Finance home</Link></nav>
  </FinanceHelpLayout>
}
const PeopleFixture = () => {
  useEffect(() => { document.title = 'People' }, [])
  return <MembersRosterPanel organisation={false} team={{ id: identity.teamId, name: 'Journey team' }} />
}
const router = createBrowserRouter([{ element: <Shell />, children: [
  { path: '/admin/site-agents', element: <PageWithHelp /> }, { path: '/projects', element: <Page /> },
  { path: '/admin', element: <PageWithHelp /> }, { path: '/admin/people', element: <PeopleFixture /> },
  { path: '/channels/new', element: <ChannelConversationComposePage /> },
  { path: '/finance/live/invoices/preparations/:preparationId', element: <FinancePreparationFixture /> },
  { path: '/admin/site-agents/new', element: <NewSiteAgentPage /> },
  { path: '/admin/site-agents/:installationId', element: <SiteAgentDetailPage /> },
] }])
await initializeLocalization()
const FixtureRoot = () => {
  const [client, setClient] = useState(api)
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }))
  useEffect(() => {
    const renew = () => setClient({ ...api })
    hostSessionEvents.addEventListener('renew', renew)
    return () => hostSessionEvents.removeEventListener('renew', renew)
  }, [])
  return <QueryClientProvider client={queryClient}>
    <AuthSessionContext.Provider value={session}><ApiClientProvider client={client}>
      <LocalBackProvider><ToastProvider><RouterProvider router={router} /></ToastProvider></LocalBackProvider>
    </ApiClientProvider></AuthSessionContext.Provider>
  </QueryClientProvider>
}
createRoot(document.getElementById('root')!).render(<FixtureRoot />)
