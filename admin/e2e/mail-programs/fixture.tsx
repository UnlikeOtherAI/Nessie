import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { ConnectedMailAccounts } from '../../src/components/features/connected-mail/ConnectedMailAccounts'
import { OrganizationProgramsSection } from '../../src/components/features/paired-agents/OrganizationProgramsSection'
import { MailAiAppsDoorway } from '../../src/components/features/paired-agents/MailAiAppsDoorway'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { useTrackLocationKey } from '../../src/navigation/redirect'
import { OrganizationPairedAgentDetailPage, PairedAgentDetailPage } from '../../src/pages/settings/PairedAgentDetailPage'
import { SecurityPage } from '../../src/pages/settings/SecurityPage'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ShakeFeedbackProvider } from '../../src/providers/ShakeFeedbackContext'
import '../../src/styles.css'

/*
 * Mail access for connected programs, against a recorded API: the device and
 * OAuth consent panels, a further team's own mailbox step, a credential's
 * mailbox list for its owner and the organisation's view of it, and the
 * doorways from Clients › Mailboxes and a Clients email channel.
 */
await initializeLocalization()
const params = new URLSearchParams(location.search)
const surface = params.get('surface') ?? 'device'
const id = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
const ORG = id(1)
const PROJECT = id(2)
const SALES = id(3)
const SUPPORT = id(4)
const CREDENTIAL = id(5)
const stamp = '2026-11-20T10:00:00Z'
const inFurtherTeam = surface === 'oauth-team'
const expired = surface === 'oauth-expired'
const oauthRequest = id(6)
const teamAvatarConsent = params.has('avatar')
  ? { organizationId: ORG, teamId: SALES,
      uoaTeamId: params.get('avatar') === 'stale' ? 'fixture-support' : 'fixture-sales', proof: 'a'.repeat(64) }
  : undefined
const calls: { path: string; body?: unknown; method: string }[] = []
let releaseResume!: () => void
const resumeReady = new Promise<void>((resolve) => { releaseResume = resolve })
let releaseDecision!: () => void
const decisionReady = new Promise<void>((resolve) => { releaseDecision = resolve })
let refuseOnce = params.has('refuseOnce')
let changedMailbox = false
let cancelled = false
let refuseCancel = params.get('cancel') === 'refuseOnce'

const choices = (team: string) => team === SALES ? [
  { source: 'gmail', accountId: id(11), label: 'Work', address: 'dana@northwind.example', scope: 'personal',
    selectionToken: 'token-sales-work' },
  { source: 'mailbox', accountId: id(12), label: 'Support', address: 'support@northwind.example', scope: 'shared',
    selectionToken: 'token-sales-support' },
] : [
  { source: 'mailbox', accountId: id(13), label: changedMailbox ? 'Help desk' : 'Support desk',
    address: 'help@northwind.example', scope: 'shared',
    selectionToken: changedMailbox ? 'token-help-desk' : 'token-support-desk' },
]

let allTeams = params.has('allTeams')
let supportMailboxes: string[] = []
const selectedTeams = [{ id: SALES, name: 'Sales' }]
const expiresAt = new Date(Date.now() + (params.has('expired') ? -1 : 1) * 86_400_000).toISOString()
const credential = (scopes: string[]) => ({
  createdAt: stamp, expiresAt, id: CREDENTIAL, label: 'Claude', lastUsedAt: stamp,
  revokedAt: params.get('revoked') ? stamp : null, scopes,
  allTeams, homeTeamId: SALES, teams: selectedTeams, tokenPrefix: 'nsa_abcd',
})
const credentialScopes = ['boards_read', 'clients_read', 'mail_read']

const client = {
  get: async (path: string) => {
    calls.push({ method: 'GET', path })
    if (path === '/api/v1/integrations/mcp/agent-access/authorization/in-progress') {
      if (expired) await resumeReady
      return { requestId: expired || (inFurtherTeam && !cancelled) ? oauthRequest : null }
    }
    if (path === '/api/v1/integrations/mcp/agent-access/credentials') return { credentials: [credential(credentialScopes)] }
    if (path === '/api/v1/integrations/mcp/agent-access/inheritance') return { enabled: false }
    if (path === '/api/v1/integrations/mcp/agent-access/org-credentials') {
      return { discoveryComplete: !params.has('incomplete'), credentials: [{ ...credential(credentialScopes), user: { displayName: 'Dana Novak', id: id(9) } }] }
    }
    if (path === '/api/auth/sessions') return []
    if (path === '/api/v1/identity/organizations/current') return { id: ORG, name: 'Northwind', administration: { status: 'allowed' } }
    if (path.startsWith('/api/v1/integrations/mcp/agent-access/pending?')) {
      if (new URLSearchParams(path.split('?')[1]).get('code') !== 'MAIL2345') {
        throw new ApiClientError('Invalid code', 'PAIRING_CODE_INVALID', 404)
      }
      return { clientName: 'Codex', credentialExpiresAt: '2027-02-20T10:00:00Z',
        requestedScopes: params.has('approvals') ? [...credentialScopes, 'approvals_write'] : credentialScopes,
        teamAvatarConsent }
    }
    if (path.startsWith('/api/v1/integrations/mcp/agent-access/authorization?')) {
      if (expired) throw new ApiClientError('Expired request', 'AUTHORIZATION_REQUEST_INVALID', 404)
      return { clientName: 'Claude', credentialExpiresAt: '2027-02-20T10:00:00Z', lastsWhileUsed: true,
        redirectHost: 'claude.ai', requestedScopes: ['boards_read', 'clients_read', 'mail_read'], teamAvatarConsent,
        ...(inFurtherTeam ? { progress: { homeTeamRefs: [SALES], mailRead: true,
          recorded: [{ id: SALES, name: 'Sales' }],
          remaining: [{ organizationRef: ORG, teamRef: params.has('blockedTeam') ? id(8) : SUPPORT }] } } : {}) }
    }
    if (path === '/api/v1/integrations/mcp/agent-access/mailboxes') return choices(inFurtherTeam || params.has('addTeam') ? SUPPORT : SALES)
    if (path === `/api/v1/integrations/mcp/agent-access/credentials/${CREDENTIAL}/mailboxes`) {
      const granted = params.has('addTeam') ? choices(SUPPORT).filter(row => supportMailboxes.includes(row.selectionToken))
        : choices(SALES)
      return granted.map(({ selectionToken: _token, ...mailbox }) => mailbox)
    }
    if (path === '/api/v1/comms/mail/accounts') return [
      { address: 'dana@northwind.example', canCompose: true, canRead: true, canSend: true, id: id(11),
        label: 'Work', scope: 'personal', source: 'gmail', status: 'active' },
    ]
    throw new Error(`Unhandled GET ${path}`)
  },
  post: async (path: string, body: Record<string, unknown>) => {
    calls.push({ body, method: 'POST', path })
    if (refuseOnce && path.endsWith('/decide')) {
      refuseOnce = false
      await decisionReady
      throw new ApiClientError('Decision refused', 'DECISION_REFUSED', 409)
    }
    if (params.has('changedMailbox') && !changedMailbox && path.endsWith('/teams')) {
      changedMailbox = true
      throw new ApiClientError('Review the mailboxes again', 'MAILBOX_SELECTION_INVALID', 409)
    }
    if (path === `/api/v1/integrations/mcp/agent-access/credentials/${CREDENTIAL}/teams`) {
      if (Array.isArray(body.mailboxSelections)) supportMailboxes = body.mailboxSelections.filter((value): value is string => typeof value === 'string')
      if (body.mode === 'all') allTeams = true
      if (body.mode === 'current') selectedTeams.push({ id: SUPPORT, name: 'Support desk' })
      return { updated: true }
    }
    const back = '/e2e/mail-programs/index.html?surface=returned'
    if (path === '/api/v1/integrations/mcp/agent-access/decide') return { approved: body.approve }
    if (path === '/api/v1/integrations/mcp/agent-access/authorization/decide') {
      // Persist across the OAuth callback navigation so the journey can inspect what Allow sent.
      sessionStorage.setItem('mailProgramsDecision', JSON.stringify(body))
      return { approved: true, redirectTo: back, remaining: [] }
    }
    if (path === '/api/v1/integrations/mcp/agent-access/authorization/teams') return { remaining: [] }
    if (path === '/api/v1/integrations/mcp/agent-access/authorization/cancel') {
      if (params.has('holdCancel')) await decisionReady
      if (refuseCancel) {
        refuseCancel = false
        throw new ApiClientError('Cancellation unavailable', 'UNAVAILABLE', 503)
      }
      if (params.get('cancel') === 'ended') {
        throw new ApiClientError('Already decided', 'PAIRING_ALREADY_DECIDED', 409)
      }
      cancelled = true
      sessionStorage.setItem('mailProgramsCancellation', JSON.stringify(calls.filter(call => call.method === 'POST')))
      return { approved: false, redirectTo: back, remaining: [] }
    }
    if (path === '/api/v1/integrations/mcp/agent-access/authorization/finish') return { approved: true, redirectTo: back, remaining: [] }
    throw new Error(`Unhandled POST ${path}`)
  },
} as unknown as ApiClient

const team = (teamId: string, teamName: string) => ({ teamId, teamName })
const me = {
  auth: { providerType: teamAvatarConsent ? 'uoa' : 'local-bootstrap' },
  context: { organizationId: ORG, projectId: PROJECT, teamId: inFurtherTeam || params.has('addTeam') ? SUPPORT : SALES },
  memberships: [{ organizationId: ORG, organizationName: 'Northwind', projects: [{ projectId: PROJECT,
    projectName: 'Northwind', teams: [team(SALES, 'Sales'), team(SUPPORT, 'Support desk')] }] }],
  ...(teamAvatarConsent ? { uoaTeams: [{ organizationId: 'fixture-northwind', teamId: 'fixture-sales',
    avatarTeamId: SALES, label: 'Sales', orgName: 'Northwind', active: true }] } : {}),
  user: { displayName: 'Dana Novak', id: id(9), roleIds: ['owner'], superAdmin: false },
}
const switches: unknown[] = []
const session = {
  me,
  reconcileSession: async () => undefined,
  sessionState: 'authenticated',
  startupSettled: true,
  switchContext: async (target: unknown) => { switches.push(target) },
  switchUoaTeam: async (target: unknown) => { switches.push(target) },
  token: null,
} as unknown as AuthSessionContextValue
Object.assign(window, { mailPrograms: { calls, releaseDecision, releaseResume, switches } })

const Probe = () => {
  useTrackLocationKey()
  const { pathname, search } = useLocation()
  return <output className="sr-only" data-testid="location">{pathname + search}</output>
}

const entry = {
  credential: `/settings/security/programs/${CREDENTIAL}`,
  'org-list': '/admin/security/programs',
  'org-credential': `/admin/security/programs/${CREDENTIAL}`,
  device: '/settings/security?tab=programs&code=MAIL2345',
  mail: '/mail',
  oauth: `/settings/security?authorize=${oauthRequest}`,
  'oauth-expired': `/settings/security?tab=programs&authorize=${oauthRequest}`,
  'oauth-team': '/settings/security?tab=programs',
}[surface] ?? '/'

const Surface = () => {
  if (surface === 'returned') return <p className="p-6">Returned to the program</p>
  if (surface === 'channel') return <div className="p-6"><MailAiAppsDoorway kind="channel" /></div>
  return (
    <Routes>
      <Route element={<SecurityPage />} path="/settings/security" />
      <Route element={<PairedAgentDetailPage />} path="/settings/security/programs/:credentialId" />
      <Route element={<OrganizationProgramsSection />} path="/admin/security/programs" />
      <Route element={<OrganizationPairedAgentDetailPage />} path="/admin/security/programs/:credentialId" />
      <Route element={<ConnectedMailAccounts />} path="/mail" />
      <Route element={<p className="p-6">Programs</p>} path="*" />
    </Routes>
  )
}

const query = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={query}><ApiClientProvider client={client}>
    <AuthSessionContext.Provider value={session}>
      <MemoryRouter initialEntries={[entry]}><Probe /><LocalBackProvider><ShakeFeedbackProvider>
        <div className="admin-frame" style={{ height: '100dvh' }}><Surface /></div>
      </ShakeFeedbackProvider></LocalBackProvider></MemoryRouter>
    </AuthSessionContext.Provider>
  </ApiClientProvider></QueryClientProvider>,
)
