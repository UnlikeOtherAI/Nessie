import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import {
  classifyEmailDomain, domainVerificationRecordName, domainVerificationRecordValue, exampleCustomTheme,
  type AutomaticMembershipDomainRecord,
} from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, MemoryRouter, Route, Routes } from 'react-router-dom'
import {
  AutomaticMembershipRulesPanel,
} from '../../src/components/features/settings/AutomaticMembershipRulesPanel'
import { CreateSecretDialog } from '../../src/components/features/settings/CreateSecretDialog'
import { UploadThemeDialog } from '../../src/components/features/settings/UploadThemeDialog'
import { Button } from '../../src/components/primitives/Button'
import { CreateTeamDialog } from '../../src/layouts/admin-shell/CreateTeamDialog'
import { StatusSection } from '../../src/layouts/admin-shell/user-menu/StatusSection'
import { automaticMembershipKeys } from '../../src/facades/automatic-membership/keys'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { BootstrapPage } from '../../src/pages/BootstrapPage'
import { LoginPage } from '../../src/pages/LoginPage'
import { TelephoneProfileSection } from '../../src/pages/settings/TelephoneProfileSection'
import { ApnsCard } from '../../src/pages/settings/push/ApnsCard'
import { FcmCard } from '../../src/pages/settings/push/FcmCard'
import { StatusesPage, StatusesSection } from '../../src/pages/settings/StatusesPage'
import { StatusDetailPage } from '../../src/pages/settings/StatusDetailPage'
import { CreateStatusDialog } from '../../src/pages/settings/statuses/CreateStatusDialog'
import { StatusScheduleForm } from '../../src/pages/settings/statuses/StatusScheduleForm'
import type { UserStatusRecord } from '../../src/lib/api-client'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { LocalizationProvider } from '../../src/providers/LocalizationProvider'
import { ThemeProvider } from '../../src/providers/ThemeProvider'
import '../../src/styles.css'
import { initializeLocalization } from '../../src/i18n/i18n'
import '@nessie/sign-in-surface/styles.css'

await initializeLocalization()

const ids = {
  user: '78000000-0000-4000-8000-000000000001',
  organization: '78000000-0000-4000-8000-000000000002',
  team: '78000000-0000-4000-8000-000000000003',
  status: '78000000-0000-4000-8000-000000000004',
}
const params = new URLSearchParams(location.search)
const surface = params.get('surface') ?? 'secrets'
const calls: Array<{ body?: unknown; path: string }> = []
const automaticPath = '/api/v1/identity/organization/automatic-membership'
const domains: AutomaticMembershipDomainRecord[] = []
type Review = 'design' | 'progress' | 'studio' | 'paused' | 'refused'
let review: Review | null = params.has('review') ? 'design' : null
const readAutomatic = () => {
  if (review === 'refused') {
    review = 'design'
    throw new ApiClientError('Read refused', 'FORBIDDEN', 403)
  }
  const design = { id: ids.team, name: 'Design' }
  const studio = { id: '78000000-0000-4000-8000-000000000006', name: 'Studio' }
  const team = review === 'studio' ? studio : design
  const verified: AutomaticMembershipDomainRecord = {
    id: '78000000-0000-4000-8000-000000000007', domain: 'studio.example.test', status: 'verified',
    recordName: domainVerificationRecordName('studio.example.test'), challengeExpiresAt: '2027-01-01T00:00:00.000Z',
    rules: [{
      id: '78000000-0000-4000-8000-000000000008', teamId: team.id, teamName: team.name, enabled: true,
      createdScope: 'organization', health: 'ok', manageable: true, grantedCount: review === 'progress' ? 1 : 0,
    }],
  }
  return {
    domains: review ? [verified] : [...domains], teamOptions: review ? [design, studio] : [],
    permissions: { manageDomains: true, manageReconciliation: true, manageRules: true },
    provisioningEnabled: review !== 'paused',
  }
}
const addDomain = (body: unknown) => {
  const input = (body as { domain: string }).domain
  const classified = classifyEmailDomain(input, domain => domain === 'co.uk')
  if (!classified.ok) {
    throw new ApiClientError('Domain rejected', 'AUTOMATIC_MEMBERSHIP_DOMAIN_REJECTED', 400,
      { reason: classified.reason })
  }
  const { domain } = classified
  const id = crypto.randomUUID()
  domains.push({
    id, domain, status: 'pending', rules: [], recordName: domainVerificationRecordName(domain),
    recordValue: domainVerificationRecordValue('fixture-only'), challengeExpiresAt: '2027-01-01T00:00:00.000Z',
  })
  return { id, domain }
}
const me = surface === 'telephone' || surface === 'team-create' ? {
  auth: { providerId: surface === 'telephone' ? 'uoa' : 'local', providerType: surface === 'telephone' ? 'uoa' : 'local' },
  context: { organizationId: ids.organization, projectId: null, teamId: ids.team },
  memberships: [],
  uoaTeams: [],
  user: { id: ids.user, email: 'person@example.test', displayName: 'Fixture Person', roleIds: ['owner'] },
} : null

activateTeamContent({ apiOrigin: location.origin, userId: ids.user,
  organizationId: ids.organization, teamId: ids.team })

const status: UserStatusRecord = {
  activeNow: false, agentEnabled: false, agentInstructions: null, clearAfterMinutes: null,
  createdAt: '2026-10-01T00:00:00.000Z', emoji: '🌿', id: ids.status, isActive: true,
  label: 'Focused', manualExpiresAt: null, organizationId: ids.organization, rules: [], schedules: [],
  updatedAt: '2026-10-01T00:00:00.000Z', userId: ids.user,
}
const statusPath = '/api/v1/identity/statuses'
const refuseClearRefresh = surface === 'status-visibility' && params.get('refresh') === 'refuse'
const statusList = { reads: 0, writes: [] as string[], active: refuseClearRefresh }
let clearRefreshRefused = false
let editedStatus = { ...status, isActive: false }
let editAttempts = 0
const readStatuses = () => {
  if (surface === 'status-edit') return [editedStatus]
  if (refuseClearRefresh && !statusList.active && !clearRefreshRefused) {
    clearRefreshRefused = true
    throw new Error('Status read refused')
  }
  if (surface === 'status-visibility') return [{
    ...status, activeNow: true, isActive: statusList.active,
    schedules: [{
      id: '78000000-0000-4000-8000-000000000005', statusId: status.id, kind: 'date_range', enabled: true,
      label: 'Studio days', timezone: 'UTC', startsAt: status.createdAt, endsAt: '2099-01-01T00:00:00.000Z',
      startTime: null, endTime: null, dayOfWeek: null, createdAt: status.createdAt, updatedAt: status.updatedAt,
    }],
  }] satisfies UserStatusRecord[]
  if (surface !== 'status-list' || params.get('list') === 'empty') return []
  statusList.reads += 1
  // First load and the refresh after activating an existing preset both fail once.
  if (statusList.reads === 1 || statusList.reads === 3) throw new Error('Status read refused')
  return [{ ...status, emoji: '📅', label: 'In a meeting', activeNow: statusList.active, isActive: statusList.active }]
}
const removeDays = surface === 'status-edit' && params.get('remove') === 'partial'
const removals: number[] = []
let refuseScheduleRead = false
const weekly = [1, 2, 3].map(dayOfWeek => ({
  id: `78000000-0000-4000-8000-00000000001${dayOfWeek}`, statusId: status.id, kind: 'weekly' as const,
  dayOfWeek, startTime: '09:00', endTime: '10:00', label: 'Studio mornings', enabled: true,
  timezone: 'UTC', startsAt: null, endsAt: null, createdAt: status.createdAt, updatedAt: status.updatedAt,
}))
const scheduled = () => ({ ...status, schedules: [...weekly] } satisfies UserStatusRecord)
const api = {
  get: async (path: string) => {
    calls.push({ path })
    if (path === automaticPath) return readAutomatic()
    if (path === '/api/v1/comms/voice/telephone/profile') return { canVerify: true, phone: null }
    if (path === '/api/v1/comms/voice/telephone/calls') return { calls: [] }
    if (path === statusPath && removeDays) {
      if (refuseScheduleRead) {
        refuseScheduleRead = false
        throw new Error('Refresh unavailable')
      }
      return [scheduled()]
    }
    if (path === statusPath) return readStatuses()
    if (path === '/api/v1/identity/themes') return { organization: null, team: null }
    return []
  },
  getPage: async () => ({ data: [], meta: { hasMore: false, nextCursor: null, total: 0 } }),
  post: async (path: string, body?: unknown) => {
    calls.push({ body, path })
    if (surface === 'theme' && path === '/api/v1/identity/themes/preview') return { manifest: exampleCustomTheme() }
    if (path === `${automaticPath}/domains`) return addDomain(body)
    if (surface === 'status-list' || surface === 'status-visibility') {
      statusList.writes.push(path)
      if (path === `${statusPath}/${ids.status}/activate`) statusList.active = true
    }
    return {}
  },
  postPage: async () => ({ data: [], meta: { hasMore: false, nextCursor: null, total: 0 } }),
  put: async (path: string, body?: unknown) => { calls.push({ body, path }); return {} },
  patch: async (path: string, body: Partial<UserStatusRecord>) => {
    calls.push({ body, path })
    if (surface !== 'status-edit' || path !== `${statusPath}/${ids.status}`) return {}
    editAttempts += 1
    if (editAttempts === 1) {
      if (params.get('save') !== 'hold') throw new Error('Status edit refused')
      await new Promise<void>((resolve) => {
        window.addEventListener('release-status', () => resolve(), { once: true })
      })
    }
    editedStatus = { ...editedStatus, ...body }
    return editedStatus
  },
  delete: async (path: string) => {
    calls.push({ path })
    if (removeDays) {
      const index = weekly.findIndex(day => path === `${statusPath}/${status.id}/schedules/${day.id}`)
      if (index < 0) throw new Error('Schedule already removed')
      removals.push(weekly[index]!.dayOfWeek)
      refuseScheduleRead = removals.length <= 2
      if (removals.length === 2) throw new Error('Day refused')
      weekly.splice(index, 1)
      return scheduled()
    }
    if (path === `${statusPath}/active`) {
      statusList.writes.push(path)
      statusList.active = false
    }
    return {}
  },
} as unknown as ApiClient

const session = {
  admission: {},
  applyMeResponse: async () => undefined,
  bootstrap: async (input: unknown) => { calls.push({ body: input, path: 'bootstrap' }) },
  bootstrapState: { bootstrapMode: true as const, bootstrapUrl: '/bootstrap' },
  devLogin: async () => undefined,
  listSignedInAccounts: async () => [],
  login: async (input: unknown) => { calls.push({ body: input, path: 'login' }) },
  logout: async () => 'signed-out', me, readCurrentToken: () => null, reconcileSession: async () => null,
  recoveryExchange: async () => { throw new Error('not used') }, refreshAccessToken: async () => null,
  refreshSession: async () => undefined, setUoaLocale: async () => undefined, sessionMode: 'cookie',
  sessionState: 'unauthenticated', signedOutReason: null, switchAccount: async () => undefined,
  switchContext: async () => undefined, switchUoaTeam: async () => undefined, token: null,
} as never

const partialSchedule = new URLSearchParams(location.search).get('schedule') === 'partial'
let scheduleAttempts = 0
const scheduleMutation = {
  isPending: false,
  mutateAsync: async (body: unknown) => {
    calls.push({ body, path: 'schedule' })
    scheduleAttempts += 1
    if (partialSchedule && scheduleAttempts === 3) throw new Error('Day refused')
    return status
  },
}
const ThemeReview = () => {
  const [access, setAccess] = useState('both')
  const [open, setOpen] = useState(true)
  useEffect(() => {
    const refresh = (event: Event) => {
      if (event instanceof CustomEvent && typeof event.detail === 'string') setAccess(event.detail)
    }
    window.addEventListener('theme-access', refresh)
    return () => window.removeEventListener('theme-access', refresh)
  }, [])
  if (!open) return access === 'none' ? <p>Read only</p>
    : <Button onClick={() => setOpen(true)}>Open theme review</Button>
  return <UploadThemeDialog open canManageTeam={access !== 'none'} canManageOrganization={access === 'both'}
    onClose={() => setOpen(false)} />
}

const Screen = () => {
  if (surface === 'theme') return <ThemeReview />
  if (surface === 'login') return <ThemeProvider><LoginPage /></ThemeProvider>
  if (surface === 'bootstrap') return <BootstrapPage />
  if (surface === 'automatic') return <AutomaticMembershipRulesPanel scope="organization" />
  if (surface === 'secrets') return <CreateSecretDialog onClose={() => undefined} onCreate={async (input) => {
    calls.push({ body: input, path: 'create-secret' })
  }} onSaved={() => undefined} open pending={false} projects={[]}
    scopeIds={{ organization: ids.organization, team: ids.team }} viewerIsOrganizationAdmin />
  if (surface === 'team-create') return <ThemeProvider><CreateTeamDialog canCreateTeam onClose={() => undefined}
    open organizationName="Fixture Organization" /></ThemeProvider>
  if (surface === 'telephone') return <TelephoneProfileSection />
  if (surface === 'apns') return <ApnsCard status={{ configured: false }} />
  if (surface === 'fcm') return <FcmCard status={{ configured: false }} />
  if (surface === 'status-list') return params.get('frame') === 'section' ? <StatusesSection /> : <StatusesPage />
  if (surface === 'status-create') return <CreateStatusDialog onClose={() => undefined} open />
  if (surface === 'status-schedule') return <StatusScheduleForm createSchedule={scheduleMutation as never}
    deleteSchedule={scheduleMutation as never} selectedStatus={status} />
  return <p>Unknown fixture surface: {surface}</p>
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})
const refreshAccess = (next: Review) => {
  review = next
  return queryClient.invalidateQueries({ queryKey: automaticMembershipKeys.all })
}
Object.assign(window, { formValidationFixture: { calls, statusList, removals, refreshAccess } })
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <ApiClientProvider client={api}>
      <AuthSessionContext.Provider value={session}>
        {surface === 'status-visibility' || surface === 'status-edit' ? (
          <MemoryRouter initialEntries={[`/settings/status/${ids.status}`]}>
            <LocalBackProvider><LocalizationProvider>
              {surface === 'status-visibility' && <aside><StatusSection onClose={() => undefined} /></aside>}
              <Routes><Route path="/settings/status/:statusId" element={<StatusDetailPage />} /></Routes>
            </LocalizationProvider></LocalBackProvider>
          </MemoryRouter>
        ) : <BrowserRouter><LocalizationProvider><Screen /></LocalizationProvider></BrowserRouter>}
      </AuthSessionContext.Provider>
    </ApiClientProvider>
  </QueryClientProvider>,
)
