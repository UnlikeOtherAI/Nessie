import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import type { PropsWithChildren } from 'react'
import { SectionFeatureGate } from '../../src/layouts/admin-shell/SectionFeatureGate'
import { useMainNavigation } from '../../src/navigation/useMainNavigation'
import { BrowserRouter, Link, useLocation } from 'react-router-dom'
import { configurableTeamSections, type TeamSectionPolicy } from '@nessie/schemas'
import type {
  AutomaticMembershipResponse,
  TeamGuestsResponse,
  TeamMemberRecord,
  TeamInvitationRecord,
  UserAlertRecord,
} from '@nessie/schemas'

import { MembersRosterPanel } from '../../src/components/features/settings/MembersRosterPanel'
import { PeoplePage } from '../../src/pages/admin/PeoplePage'
import { initializeLocalization } from '../../src/i18n/i18n'
import { AlertsBell } from '../../src/layouts/admin-shell/AlertsBell'
import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import { FocusModeProvider } from '../../src/providers/FocusModeProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import '../../src/styles.css'
import '../../src/providers/notifications.css'

const params = new URLSearchParams(location.search)

const SessionReady = ({ children }: PropsWithChildren) => {
  const { sessionState } = useAuthSession()
  return sessionState === 'loading' ? null : children
}
const MemberNavigation = () => {
  const entries = useMainNavigation()
  const { pathname } = useLocation()
  return <><nav>{entries.map(item => <Link key={item.id} to={item.to}>{item.destination.title}</Link>)}</nav>
    <SectionFeatureGate><output aria-label="Opened section">{pathname}</output></SectionFeatureGate></>
}
const scope = params.get('scope') === 'organization' ? 'organization' : 'team'
// The team a team-scoped roster shows. By default the session's working team;
// `?otherTeam` is a team the viewer reads without working in it, whose reads
// and writes — its automatic access rules' too — must name it.
const DESIGN_ID = '10000000-0000-4000-8000-000000000017'
const SALES_ID = '10000000-0000-4000-8000-000000000019'
const SALES_RULE_ID = '10000000-0000-4000-8000-000000000020'

// A team's roster runs signed out, as it always has. `?signedIn` is a session
// on an instance with automatic team access switched on, which is what offers
// the Automatic team access tab at all.
//
// The organisation's roster always carries a session, as it does in the app:
// it is handed no team, so its invitation form sends to the working team the
// session names — Design, from the sign-in provider's directory (`?uoaActive`)
// or from the person's own memberships.
const TOKEN_KEY = 'nessie.admin.token'
const automaticAccess = params.has('signedIn') || params.has('uoaActive')
if (automaticAccess || scope === 'organization') {
  const me = {
    auth: { autoRedirectToSso: false, providerId: 'uoa',
      providerType: params.has('uoaActive') ? 'uoa' as const : 'local-bootstrap' as const },
    context: {
      ...(params.has('memberView') ? { allowedSections: ['dev', 'comms'] } : {}),
      bootstrapMode: false,
      organizationId: '10000000-0000-4000-8000-000000000021',
      projectId: '10000000-0000-4000-8000-000000000022',
      teamId: DESIGN_ID,
    },
    features: { automaticMembership: automaticAccess },
    ...(params.has('uoaActive') ? { uoaTeams: [{ active: true,
      label: 'Design', organizationId: '10000000-0000-4000-8000-000000000021',
      teamId: 'uoa-design-team' }] } : {}),
    ...(scope === 'organization' && !params.has('uoaActive') ? { memberships: [{
      organizationId: '10000000-0000-4000-8000-000000000021', organizationName: 'Parity',
      projects: [{ projectId: '10000000-0000-4000-8000-000000000022', projectName: 'General',
        teams: [{ teamId: DESIGN_ID, teamName: 'Design' }] }],
    }] } : {}),
    session: { issuedAt: '2026-09-12T10:00:00.000Z', sessionId: 'member-management-e2e' },
    user: {
      displayName: 'Ada Admin', email: 'ada@example.test', id: '10000000-0000-4000-8000-000000000023',
      roleIds: ['member'], superAdmin: false,
    },
  }
  const networkFetch = window.fetch.bind(window)
  window.localStorage.setItem(TOKEN_KEY, 'member-management-e2e')
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.origin)
    if (url.pathname === '/api/auth/me') return Response.json({ data: me })
    return networkFetch(input, init)
  }
} else {
  window.localStorage.removeItem(TOKEN_KEY)
}
const team = params.has('otherTeam')
  ? { id: SALES_ID, name: 'Sales', workingTeam: false }
  : { id: DESIGN_ID, name: 'Design', workingTeam: true }
const readOnly = params.has('readOnly')
const fail = params.get('fail')
const peoplePage = fail === 'organization-read' || fail === 'teams-read'
const noPermissions = params.has('noPermissions')
const pendingApproval = params.has('pendingApproval')
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const permissions = {
  addMember: !readOnly && !noPermissions, changeMemberRole: !readOnly && !noPermissions,
  removeMember: !readOnly && !noPermissions, deactivateMember: !readOnly && !noPermissions,
  reactivateMember: !readOnly && !noPermissions, viewMemberEmail: true,
  teamRoleOptions: ['admin', 'member'], orgRoleOptions: noPermissions ? [] : ['admin', 'member'],
}
let members: TeamMemberRecord[] = [
  { uoaSub: 'subject-jakub', displayName: 'Jakub Rafaj', email: 'jakub@example.test',
    teamRole: 'member', orgRole: 'member', status: 'ACTIVE' },
]
let invitations: TeamInvitationRecord[] = [
  { inviteId: 'invite-existing', email: 'pending@example.test', status: 'pending',
    team: { id: 'team-external', name: 'Design' },
    ...(pendingApproval ? { approvalStatus: 'pending' } : {}) },
]
let access = true
// A mutation is recorded by its pathname and, beside it, the team it named
// (`?team=`), so an assertion can check both.
const calls: { method: string; path: string; body?: unknown; team?: string | null }[] = []
const failedRuleId = '10000000-0000-4000-8000-000000000015'
const automaticMembership: AutomaticMembershipResponse = {
  domains: [{
    challengeExpiresAt: '2026-09-13T00:00:00.000Z',
    domain: 'example.test',
    id: '10000000-0000-4000-8000-000000000016',
    recordName: '_nessie-domain-verification.example.test',
    rules: [{
      createdScope: 'organization', enabled: true, grantedCount: 4,
      health: 'needs_reauthorization', healthReason: 'The original grant expired.',
      id: failedRuleId, manageable: true, teamId: '10000000-0000-4000-8000-000000000017',
      teamName: 'Design',
    }],
    status: 'active',
  }],
  permissions: { manageDomains: true, manageReconciliation: true, manageRules: true },
  provisioningEnabled: true,
  teamOptions: [{ id: '10000000-0000-4000-8000-000000000017', name: 'Design' }],
}
// A team's rules, as the team route answers a team administrator: the proven
// domains, only this team's rule on each, and no organisation-level controls.
const salesAutomaticMembership: AutomaticMembershipResponse = {
  domains: automaticMembership.domains.map((domain) => ({
    ...domain,
    rules: [{
      createdScope: 'team', enabled: true, grantedCount: 2,
      health: 'needs_reauthorization', healthReason: 'The original grant expired.',
      id: SALES_RULE_ID, manageable: true, teamId: SALES_ID, teamName: 'Sales',
    }],
  })),
  permissions: { manageDomains: false, manageReconciliation: false, manageRules: true },
  provisioningEnabled: true,
  teamOptions: [],
}
let alerts: UserAlertRecord[] = [{
  actorAgentId: null, actorDisplayName: null, actorUserId: null,
  automaticMembershipRuleId: failedRuleId, automaticMembershipRuleTeamName: 'Design',
  boardSourceId: null, callId: null, channelId: null, channelLabel: null,
  createdAt: '2026-09-12T10:00:00.000Z', id: '10000000-0000-4000-8000-000000000018',
  kind: 'automatic_membership_health', knowledgePageId: null, messageId: null,
  workflowRunId: null,
  metadata: null, projectId: null, readAt: null, rootMessageId: null, taskId: null,
  threadId: null, triggerId: null,
}]
Object.assign(window, {
  memberManagementCalls: calls,
  refetchMemberManagementQueries: () => queryClient.refetchQueries(),
})
const page = (items: unknown[], grants: unknown) => ({
  data: { items, permissions: grants },
  meta: { hasMore: false, limit: 25, total: items.length },
})
// The people read model: the provider's roster, a person's teams on the
// organisation's, and the team a team roster is named on it.
const people = (url: URL) => {
  const rows = members.filter((member) => member.status === url.searchParams.get('status'))
  return {
    data: {
      items: scope === 'organization'
        ? rows.map((member) => ({ ...member, teams: [{ id: DESIGN_ID, name: 'Design', role: member.teamRole }] }))
        : rows,
      permissions,
      source: 'provider',
      ...(url.searchParams.get('team') ? { team: { id: team.id, name: team.name } } : {}),
    },
    meta: { hasMore: false, limit: 25, total: rows.length },
  }
}
const proof = { id: '10000000-0000-4000-8000-000000000081', name: 'First proof' }
const launch = { id: '10000000-0000-4000-8000-000000000082', name: 'Launch' }
const guest = { uoaSub: 'subject-robin', userId: '10000000-0000-4000-8000-000000000083',
  displayName: 'Robin King', email: 'robin@example.test', projects: [launch] }
let guestReads = 0
let guestLeft = false
const readGuests = () => {
  guestReads += 1
  if ((fail === 'guests' && guestReads === 1) || (fail === 'guest-refresh' && guestReads === 2)) {
    throw new ApiClientError('Guest list unavailable', 'FORBIDDEN', 403)
  }
  if (fail === 'guest-left' && guestReads > 1) guestLeft = true
  const data: TeamGuestsResponse = {
    items: guestLeft ? [] : [structuredClone(guest)],
    shareableProjects: fail === 'guest-empty' || (fail === 'guest-projects' && guestReads > 1) ? []
      : fail === 'guest-refresh' && guestReads > 2 ? [launch] : [proof, launch],
  }
  return { data, meta: { hasMore: false, total: data.items.length } }
}

const sectionDefaults = new Set(configurableTeamSections)
const memberOverrides = new Map<string, TeamSectionPolicy['overrides']>()
const sectionPolicy = (url: URL) => ({ defaults: [...sectionDefaults],
  overrides: memberOverrides.get(url.searchParams.get('subject') ?? '') ?? {} })

const getPage = async (path: string) => {
  calls.push({ method: 'GET', path })
  const url = new URL(path, location.origin)
  if (peoplePage && (path === '/api/v1/identity/organizations/current' || path === '/api/v1/identity/teams')) {
    const organization = path.endsWith('/current')
    if (organization === (fail === 'organization-read') && calls.filter(call => call.path === path).length === 1) {
      throw new Error('People directory unavailable')
    }
    return organization
      ? { name: 'Parity', nameManagedExternally: true, administration: { status: 'allowed' } }
      : [{ ...team, organizationWide: false }]
  }
  if (url.pathname === '/api/v1/identity/team/section-access') return sectionPolicy(url)
  if (url.pathname === '/api/v1/identity/people') return people(url)
  if (url.pathname === '/api/v1/identity/team/guests') return readGuests()
  if (url.pathname === '/api/v1/billing-platform/billing/capability') return { canManageBilling: !params.has('billingReadOnly') }
  if (url.pathname === '/api/v1/messaging/alerts') return alerts
  if (url.pathname === '/api/v1/messaging/alerts/summary') {
    return {
      assignedWork: { projects: {}, total: 0 },
      knowledge: { projects: {}, total: 0 },
      unreadCount: alerts.filter((alert) => alert.readAt === null).length,
    }
  }
  // The team route answers for the team it names.
  if (url.pathname.endsWith('/automatic-membership')) {
    return url.searchParams.get('team') === SALES_ID ? salesAutomaticMembership : automaticMembership
  }
  if (path.includes('/candidates')) {
    if (fail === 'search') throw new Error('Directory unavailable')
    return page([{ uoaSub: 'subject-ondrej', displayName: 'Ondřej Novák' }],
      { addMember: !readOnly && !noPermissions, searchMemberCandidates: true })
  }
  if (url.pathname.endsWith('/teams')) {
    if (fail === 'access') throw new Error('Directory unavailable')
    return page([{ id: 'team-external', name: 'Design', hasAccess: access }], { changeTeamAccess: !readOnly && !noPermissions })
  }
  if (path.includes('invitations')) return page(invitations, { addMember: !readOnly && !noPermissions, viewPendingInvitations: true })
  if (url.pathname.endsWith('/members')) return page(members.filter((member) => member.status === url.searchParams.get('status')), permissions)
  throw new Error(`Unexpected GET ${path}`)
}
const mutate = (method: string) => async (target: string, body?: Record<string, unknown>) => {
  const url = new URL(target, location.origin)
  const path = url.pathname
  calls.push({ method, path, body, team: url.searchParams.get('team') })
  if (path === `/api/v1/identity/team/guests/${guest.uoaSub}` && method === 'DELETE') {
    guestLeft = true
    return { ok: true }
  }
  if (path === `/api/v1/identity/team/guests/${guest.userId}/projects` && method === 'PUT') {
    const ids = body?.projectIds
    guest.projects = [proof, launch].filter(project => Array.isArray(ids) && ids.includes(project.id))
    return { ok: true }
  }
  if (path === '/api/v1/identity/team/section-access' && method === 'PATCH') {
    const section = configurableTeamSections.find(id => id === body?.section)
    if (!section || url.searchParams.get('teamId') !== team.id || readOnly) throw new Error('Access denied')
    const subject = url.searchParams.get('subject')
    if (subject) {
      const overrides = memberOverrides.get(subject) ?? {}
      if (typeof body?.allowed === 'boolean') overrides[section] = body.allowed
      else delete overrides[section]
      memberOverrides.set(subject, overrides)
    } else if (body?.allowed === false) sectionDefaults.delete(section)
    else sectionDefaults.add(section)
    return sectionPolicy(url)
  }
  if (params.has('slow')) await new Promise((done) => window.setTimeout(done, 150))
  if (path.endsWith('/role') && (fail === 'role'
    || (fail === 'second-role' && calls.filter((call) => call.path === path).length === 2))) {
    throw new ApiClientError('Your permission to change this role has changed. Reload members and try again.', 'FORBIDDEN', 403)
  }
  if (fail === 'invite' && (path.endsWith('/invitations') || path.endsWith('/member-invitations'))) {
    throw new ApiClientError('Your permission to send invitations has changed. Reload members and try again.', 'FORBIDDEN', 403)
  }
  if (fail === 'setup' && method === 'POST' &&
    ['/resend', '/invitations', '/member-invitations', '/members'].some((suffix) => path.endsWith(suffix))) {
    throw new ApiClientError('Add or update a payment method.', 'BILLING_SETUP_REQUIRED', 402)
  }
  if (fail === 'billing' && method === 'POST' && path.endsWith('/resend')) {
    throw new ApiClientError('Review Credits and billing.', 'MEMBER_BILLING_REQUIRED', 402)
  }
  if (fail === 'payment' && method === 'POST' && path.endsWith('/resend')) {
    throw new ApiClientError('Complete the seat payment.', 'SEAT_PAYMENT_REQUIRED', 402)
  }
  if ((fail === 'seats' || fail === 'payment') && method === 'POST' &&
    ['/invitations', '/member-invitations', '/members'].some((suffix) => path.endsWith(suffix))) {
    if (fail === 'payment') throw new ApiClientError('Complete the seat payment.', 'SEAT_PAYMENT_REQUIRED', 409)
    throw new ApiClientError('All seats are in use.', 'SEAT_CAPACITY_EXCEEDED', 409)
  }
  if (path.endsWith('/role')) members = members.map((member) => path.includes('/organization/members/')
    ? { ...member, orgRole: String(body?.role) }
    : { ...member, teamRole: String(body?.role) })
  else if (path.endsWith('/teams')) access = (body?.teamIds as string[]).includes('team-external')
  else if (path.endsWith('/deactivate')) members = members.map((member) => ({ ...member, status: 'DEACTIVATED' }))
  else if (path.endsWith('/reactivate')) members = members.map((member) => ({ ...member, status: 'ACTIVE' }))
  else if (method === 'DELETE') members = []
  else if (path.endsWith('/revoke')) invitations = []
  else if (path.endsWith('/invitations') || path.endsWith('/member-invitations')) {
    const email = String(body?.email)
    const teams = { [DESIGN_ID]: 'Design', 'team-external': 'Design' } as Record<string, string>
    // The organisation form names the current team; the team form sends to
    // the roster's named team.
    const teamIds = Array.isArray(body?.teamIds) ? body.teamIds as string[] : ['team-external']
    for (const teamId of teamIds) {
      // UOA, not this fixture or Nessie, owns the one-actionable-invitation rule
      // for the exact target team and normalized email. A repeated form submit
      // sends another request but keeps one pending row, modelling UOA's resend.
      const hasPendingInvitation = invitations.some((invitation) =>
        invitation.email?.trim().toLowerCase() === email.trim().toLowerCase()
        && invitation.team?.id === teamId)
      if (!hasPendingInvitation) invitations.push({
        inviteId: `invite-new-${teamId}`, email, name: body?.name as string | undefined,
        status: 'pending', team: { id: teamId, name: teams[teamId] ?? teamId },
      })
    }
    return { ok: true, invitedTeamIds: teamIds, failedTeamIds: [] }
  }
  else if (path.endsWith('/members')) members.push({ uoaSub: 'subject-ondrej', displayName: 'Ondřej Novák', status: 'ACTIVE' })
  else if (path === '/api/v1/messaging/alerts/read') alerts = alerts.map((alert) => (
    (body?.ids as string[] | undefined)?.includes(alert.id) || body?.all === true
      ? { ...alert, readAt: '2026-09-12T10:01:00.000Z' }
      : alert
  ))
  return { ok: true }
}
const client = { getPage, get: getPage, post: mutate('POST'), put: mutate('PUT'),
  delete: mutate('DELETE'), patch: mutate('PATCH') } as unknown as ApiClient
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Fixture root missing')
document.documentElement.dataset.theme = 'sandstone'
// The roster's words come from the catalogs, which nothing else on this page loads.
await initializeLocalization()
createRoot(root).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionProvider><ApiClientProvider client={client}><FocusModeProvider><BrowserRouter>
      {/* The shell's toast surface, which the roster's confirmations go through. */}
      <SessionReady><ToastProvider>
        {params.has('memberView') ? <MemberNavigation /> : <main className="h-screen bg-[color:var(--main)] text-[color:var(--tx)]">
          {peoplePage ? <PeoplePage /> : <>
            <div className="flex justify-end p-3"><AlertsBell /></div>
            {/* `scope=organization` is the administrator's Everyone tab alone; otherwise the team's roster. */}
            <MembersRosterPanel organisation={scope === 'organization'} {...(scope === 'team' ? { team } : {})} />
          </>}
        </main>}
      </ToastProvider></SessionReady>
    </BrowserRouter></FocusModeProvider></ApiClientProvider></AuthSessionProvider>
  </QueryClientProvider>,
)
