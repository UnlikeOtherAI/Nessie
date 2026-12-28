import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { ChannelRecordSchema } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { FeedbackPage } from '../../src/pages/FeedbackPage'
import { ModelPricingPage } from '../../src/pages/admin/ModelPricingPage'
import { ThreadsPage } from '../../src/pages/ThreadsPage'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { SyncRun } from '../../src/components/features/hubspot-sync/SyncRun'
import { TeamsPage } from '../../src/pages/admin/TeamsPage'
import { StatusesPage } from '../../src/pages/settings/StatusesPage'
import { ComputersPage } from '../../src/pages/ComputersPage'
import { AgentsList } from '../../src/components/features/agents/AgentsList'
import { TriggersPage } from '../../src/pages/TriggersPage'
import { ProjectDirectoryPage } from '../../src/pages/project/ProjectDirectoryPage'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { DataTable } from '../../src/components/shared/DataTable'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { ShakeFeedbackProvider } from '../../src/providers/ShakeFeedbackContext'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import '../../src/styles.css'

await initializeLocalization()
const params = new URLSearchParams(location.search)
const surface = params.get('surface') ?? 'feedback'
const state = params.get('state') ?? 'many'
const count = state === 'empty' ? 0 : state === 'short' ? 1 : 31
const stamp = '2026-10-02T10:00:00.000Z'
activateTeamContent({ apiOrigin: location.origin, userId: params.get('viewer') ?? 'fixture-reader',
  organizationId: 'fixture-org', teamId: 'fixture-team' })
const id = (index: number) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`
let feedback = Array.from({ length: count }, (_, index) => ({
  id: id(index), title: `Feedback ${index + 1}`, body: 'An actionable report with enough detail to reproduce the issue.',
  createdAt: stamp, status: 'saved', attachmentId: null, attachmentFilename: null,
  githubIssueNumber: index === 0 ? 42 : null, githubIssueUrl: index === 0 ? 'https://github.com/example/repo/issues/42' : null,
}))
let pricing = Array.from({ length: count }, (_, index) => ({
  profileId: id(index), provider: 'example', modelPattern: `model-${index + 1}`, currency: 'USD',
  source: index === 0 ? 'manual' : 'provider_default', inputPerMillion: 1, outputPerMillion: 2,
  cachedInputPerMillion: 0.5, cachedOutputPerMillion: 0.25, cacheReadPerMillion: null,
  cacheWritePerMillion: 0.75, effectiveFrom: stamp, effectiveTo: null,
}))
const agents = Array.from({ length: count }, (_, index) => ({
  id: id(index), name: `Agent ${index + 1}`, role: 'assistant', status: 'idle', visibility: 'team',
  agentKind: 'shared', lastActivityAt: null, channelIds: [], createdAt: stamp, updatedAt: stamp, systemManaged: false,
  ownerUserId: null, owner: null, todosEnabled: false, provider: 'test',
}))
const triggers = Array.from({ length: count }, (_, index) => ({
  id: id(index), name: `Trigger ${index + 1}`, status: 'active', type: 'manual', config: {}, enabled: true,
  createdAt: stamp, updatedAt: stamp,
}))
const computers = Array.from({ length: count }, (_, index) => ({
  id: id(index), label: `Computer ${index + 1}`, authorizationRevision: 1, status: 'online',
  scope: { kind: 'private', organizationId: id(999) }, pairedByViewer: true, profiles: [],
  viewerAccess: { kind: 'owner' },
  createdAt: stamp, updatedAt: stamp,
}))
const projects = Array.from({ length: count }, (_, index) => ({
  id: id(index), name: `Project ${index + 1}`, description: 'A project with members and a clear purpose.',
  visibility: index === 1 ? 'protected' : 'public', access: index === 0 ? 'full' : 'limited', members: [],
  ...(index === 0 ? { viewerIsMember: true, project: {
    id: id(index), name: `Project ${index + 1}`, organizationId: id(999),
    avatarEmoji: null, avatarAttachmentId: null, memberCount: 0, createdAt: stamp,
  } } : {}),
}))
const activity = Array.from({ length: count }, (_, index) => ({
  rootMessageId: id(index), threadId: id(index + 100), threadTitle: `Conversation ${index + 1}`,
  threadAgentId: null, channelId: id(500), channelLabel: 'Design', replyCount: 0,
  unread: state === 'unread' && index < 11,
  root: { id: id(index), content: `Question ${index + 1}`, createdAt: stamp },
  latestReply: { id: id(index), content: `Question ${index + 1}`, createdAt: stamp },
}))
const syncItems = Array.from({ length: count }, (_, index) => ({
  id: id(index), group: 'contacts', sourceSide: 'hubspot', state: 'review',
  source: { id: String(index), label: `Contact ${index + 1}`, values: { name: `Contact ${index + 1}` },
    stamp: '1', visibility: 'team', companies: [] },
  target: null, candidates: [], reason: 'name_company_review', conflictFields: [], errorCode: null,
}))
const calls: Array<{ method: string; path: string; body?: unknown }> = []
let failWrite = true
let activation = 0
let openCount = 0
let failActivity = state === 'retry'
let failDirectory = params.get('directory') === 'retry'
let refuseMark = params.get('refuseMark') === '1'
const page = (path: string) => {
  calls.push({ method: 'GET', path })
  if (state === 'error') throw new ApiClientError('Unavailable', 'UNAVAILABLE', 503)
  const query = new URLSearchParams(path.split('?')[1])
  const limit = Number(query.get('limit') ?? 25)
  const cursor = Number(query.get('cursor') ?? 0)
  const offset = query.get('direction') === 'backward' ? Math.max(0, cursor - limit) : cursor
  if (path.includes('/messages')) return { data: [], meta: { hasMore: false } }
  const hasMore = offset + limit < count
  const meta = { total: count, hasMore, nextCursor: hasMore ? String(offset + limit) : null, prevCursor: null }
  if (path.startsWith('/api/v1/messaging/threads/activity')) {
    if (failActivity) {
      failActivity = false
      throw new ApiClientError('Unavailable', 'UNAVAILABLE', 503)
    }
    const unread = activity.filter((row) => row.unread)
    const rows = query.get('unread') === 'true' ? unread : activity
    const more = offset + limit < rows.length
    return {
      data: { items: rows.slice(offset, offset + limit).map((row) => ({ ...row })), unreadTotal: unread.length },
      meta: { hasMore: more, nextCursor: more ? String(offset + limit) : null, prevCursor: null },
    }
  }
  if (path.startsWith('/api/v1/comms/hubspot-sync')) return {
    data: { items: syncItems.slice(offset, offset + limit), nextCursor: meta.nextCursor }, meta,
  }
  const all = path.startsWith('/api/v1/billing-platform/feedback') ? feedback : path.startsWith('/api/v1/agents') ? agents
    : path.startsWith('/api/v1/workflows/triggers') ? triggers : path.startsWith('/api/v1/executors') ? computers
    : path.startsWith('/api/v1/tasks/projects') ? projects : pricing
  return { data: all.slice(offset, offset + limit), meta: {
    total: all.length, hasMore: offset + limit < all.length,
    nextCursor: offset + limit < all.length ? String(offset + limit) : null,
    prevCursor: offset > 0 ? String(offset) : null,
  } }
}
const client = {
  getPage: async (path: string) => page(path),
  get: async (path: string) => {
    if (surface === 'threads' && params.get('directory') === 'retry' && path === '/api/v1/messaging/channels') {
      calls.push({ method: 'GET', path })
      if (failDirectory) {
        failDirectory = false
        throw new ApiClientError('Unavailable', 'UNAVAILABLE', 503)
      }
      return [ChannelRecordSchema.parse({
        id: id(500), defaultThreadId: id(100), label: 'Design', type: 'standard', visibility: 'public',
        organizationId: id(999), teamId: id(998), projectId: id(700), projectName: 'Project', teamName: 'Team',
        viewerCanPost: true, viewerCanManage: true, viewerCanManageAgents: true, viewerIsMember: true,
        createdAt: stamp, updatedAt: stamp,
      })]
    }
    if (path.startsWith('/api/v1/comms/hubspot-sync/') && path.includes('/schema?')) return {
      groups: [{ group: 'contacts', deepcrm: [], hubspot: [], errorCode: null }],
    }
    if (path.startsWith('/api/v1/messaging/threads/') && path.includes('/messages/')) return { message: {
      id: path.split('/').at(-1), role: 'user', authorId: id(900), content: 'A question for the team.',
      createdAt: stamp, threadId: path.split('/')[5],
    } }
    if (path === '/api/v1/agents' || path.startsWith('/api/v1/agents?')) return agents
    const sharing = /^\/api\/v1\/executors\/([^/]+)\/sharing\?/.exec(path)
    if (sharing) return {
      executorId: sharing[1], teamId: id(998), ownerUserId: id(900), everyone: false,
      people: [], projects: [], availablePeople: [], availableProjects: [],
    }
    if (path === '/api/v1/executors/folder-sync') return { computers: [] }
    if (path === '/api/v1/executors' || path.startsWith('/api/v1/executors?')) return computers
    if (path.startsWith('/api/v1/identity/teams')) return Array.from({ length: count }, (_, i) => ({ id: id(i), name: `Team ${i + 1}`, memberCount: i + 1 }))
    if (path.startsWith('/api/v1/identity/statuses')) return Array.from({ length: count }, (_, index) => ({
      id: id(index), label: index === 0 ? 'Working' : `Status ${index + 1}`,
      emoji: '💼', activeNow: false, isActive: false, schedules: [],
    }))
    return []
  },
  delete: async (path: string) => {
    calls.push({ method: 'DELETE', path })
    if (failWrite) throw new ApiClientError('Unavailable', 'UNAVAILABLE', 503)
    pricing = pricing.filter((profile) => !path.endsWith(profile.profileId))
    return {}
  },
  post: async (path: string, body: { title: string; body: string; rootMessageId?: string }) => {
    calls.push({ method: 'POST', path, body })
    if (path.startsWith('/api/v1/messaging/threads/') && path.endsWith('/read')) {
      if (refuseMark) {
        refuseMark = false
        throw new ApiClientError('Unavailable', 'UNAVAILABLE', 503)
      }
      for (const row of activity) {
        if (path === '/api/v1/messaging/threads/activity/read'
          || (path === `/api/v1/messaging/threads/${row.threadId}/read` && row.rootMessageId === body.rootMessageId)) {
          row.unread = false
        }
      }
      return { ok: true }
    }
    if (path === '/api/v1/billing-platform/feedback') {
      if (failWrite) throw new ApiClientError('Unavailable', 'UNAVAILABLE', 503)
      const record = { ...feedback[0]!, id: id(100), title: body.title, body: body.body, createdAt: stamp,
        status: 'saved', attachmentId: null, attachmentFilename: null, githubIssueNumber: null, githubIssueUrl: null }
      feedback = [record, ...feedback]
      return record
    }
    if (path.endsWith('/sync')) return { publishedModels: 1, added: 0, updated: 0, ownerPriced: 0, repricedEvents: 0 }
    return {}
  },
} as unknown as ApiClient
const session = { token: null, me: {
  auth: { providerType: 'local' }, context: { organizationId: id(999), teamId: id(998) }, memberships: [],
  user: {
    id: id(900), displayName: 'Fixture reader', roleIds: ['owner'],
    superAdmin: surface === 'pricing' && !params.has('ownerOnly'),
  },
} } as never
const query = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
Object.assign(window, { indexFixture: {
  calls, saved: () => feedback.map((record) => record.title), allowWrite: () => { failWrite = false },
  counts: () => ({ activation, openCount }),
} })
const view = surface === 'threads' ? <PhoneNavigationProvider><ThreadsPage /></PhoneNavigationProvider>
  : surface === 'sync' ? <SyncRun
  viewer={id(900)} team={id(998)} canConfigure config={{ groups: {} }}
  run={{ id: id(800), state: 'review', ownedByViewer: true, scanned: count, total: count, needsReview: count,
    done: 0, errorCode: null, createdAt: stamp, updatedAt: stamp }} /> : surface === 'agents' ? <AgentsList /> : surface === 'triggers' ? <TriggersPage />
  : surface === 'computers' ? <ComputersPage /> : surface === 'projects' ? <ProjectDirectoryPage />
  : surface === 'pricing' ? <ModelPricingPage /> : surface === 'teams' ? <TeamsPage />
  : surface === 'statuses' ? <StatusesPage /> : surface === 'keyboard' ? <DataTable
    columns={[{ key: 'action', header: 'Action', render: () => <button onClick={(event) => {
      event.stopPropagation(); activation += 1
    }} type="button">Activate</button> }]} expandable={false} label="Keyboard table"
    onRowClick={() => { openCount += 1 }} rowActionLabel={() => 'Open row'} rowKey={() => 'row'} rows={[{}]} />
    : <FeedbackPage />
const router = createBrowserRouter([{ path: '*', element: <LocalBackProvider>
  <ShakeFeedbackProvider><ToastProvider>
    <div className={`admin-frame ${params.has('native') ? 'has-native-android-shell' : ''}`}
      style={{ height: '100dvh', '--nessie-native-bottom-overlay': '64px' } as React.CSSProperties}>
      {view}
    </div>
  </ToastProvider></ShakeFeedbackProvider>
</LocalBackProvider> }])
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={query}><ApiClientProvider client={client}>
    <AuthSessionContext.Provider value={session}><RouterProvider router={router} /></AuthSessionContext.Provider>
  </ApiClientProvider></QueryClientProvider>,
)
