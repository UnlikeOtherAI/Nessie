import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, useNavigate } from 'react-router-dom'
import { ProjectBacklogTab } from '../../src/pages/project/ProjectBacklogTab'
import { CustomAppDialog } from '../../src/components/features/apps/CustomAppDialog'
import { PricingDialog } from '../../src/components/features/usage/PricingDialog'
import { useTrackLocationKey } from '../../src/navigation/redirect'
import { announcementKeys } from '../../src/facades/announcements/keys'
import { FooterSurface, footerClient } from './footer-surfaces'
import { FocusSurfaces } from './focus-surfaces'
import { PolicyPage } from '../../src/pages/PolicyPage'
import { AnnouncementsPage } from '../../src/pages/AnnouncementsPage'
import { CommsSavedRepliesPage } from '../../src/pages/comms/CommsSavedRepliesPage'
import { SecurityPage } from '../../src/pages/settings/SecurityPage'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { ShakeFeedbackProvider } from '../../src/providers/ShakeFeedbackContext'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

await initializeLocalization()
const surface = new URLSearchParams(location.search).get('surface') ?? 'policy'
const stamp = '2026-10-02T10:00:00Z'
const id = (i: number) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`
let failed = true
let newsReadFailure = new URLSearchParams(location.search).get('newsRead') === 'fail' ? 503 : 0
const calls: unknown[] = []
const customApps: unknown[] = []
const rules = Array.from({ length: 31 }, (_, i) => ({ id: id(i), scope: 'organization', scopeId: id(900),
  resourceType: 'agent', action: 'view', effect: 'allow', priority: i, conditions: null,
  bindings: [{ id: id(i), actorType: 'role', actorId: 'member' }], defaultRule: i === 0 ? 'protected' : null, createdAt: stamp }))
const articles = Array.from({ length: 31 }, (_, i) => ({ id: id(i), title: `Article ${i + 1}`, body: 'Complete article body',
  imageUrl: null, youtubeUrl: null, youtubeId: null, publishedAt: null, publicationVersion: null,
  createdAt: stamp, updatedAt: stamp }))
const sessions = Array.from({ length: 31 }, (_, i) => ({ sessionId: id(i), current: i === 0,
  createdAt: stamp, lastUsedAt: stamp, userAgent: 'Mozilla/5.0 Chrome/130',
  ipAddress: '127.0.0.1', deviceName: `Device ${i + 1}` }))
const iterations: unknown[] = []
const client = {
  getPage: async (path: string) => {
    calls.push(path)
    if (path.startsWith('/api/v1/knowledge/spaces')) return { data: [
      { id: id(501), name: 'Foreign space', teamId: id(903), canWrite: false },
      { id: id(502), name: 'Selected space', teamId: id(902), canWrite: true },
    ], meta: { nextCursor: null } }
    if (!path.startsWith('/api/v1/workflows/policy/rules')) throw new Error(`Unhandled ${path}`)
    const query = new URLSearchParams(path.split('?')[1]); const limit = Number(query.get('limit') ?? 25)
    const cursor = Number(query.get('cursor') ?? 0)
    const offset = query.get('direction') === 'backward' ? Math.max(0, cursor - limit) : cursor
    return { data: rules.slice(offset, offset + limit), meta: { total: rules.length,
      hasMore: offset + limit < rules.length, nextCursor: offset + limit < rules.length ? String(offset + limit) : null,
      prevCursor: offset > 0 ? String(offset) : null } }
  },
  get: async (path: string) => {
    calls.push(path)
    if (path === '/api/v1/tasks/projects') return [{ id: id(801), name: 'Fixture project', teamId: id(902), archivedAt: null }]
    if (path === '/api/v1/billing-platform/platform/announcements') {
      if (newsReadFailure) {
        const status = newsReadFailure
        newsReadFailure = 0
        throw new ApiClientError('Read failed', status === 403 ? 'FORBIDDEN' : 'UNAVAILABLE', status)
      }
      return { banner: null, articles: [...articles] }
    }
    if (path === '/api/v1/identity/teams') return [{ id: id(903), name: 'Foreign first', projectId: id(800) },
      { id: id(902), name: 'Selected team', projectId: id(801) }]
    if (path === `/api/v1/tasks/projects/${id(801)}/iterations`) return [...iterations]
    if (path === `/api/v1/tasks?project=${id(801)}`) return []
    if (path === '/api/auth/sessions') return sessions
    if (path === '/api/v1/integrations/mcp/agent-access/authorization/in-progress') return null
    if (path.startsWith('/api/v1/integrations/mcp/agent-access/pending?')) {
      const code = new URLSearchParams(path.split('?')[1]).get('code')
      if (code !== 'WXYZ2345') throw new ApiClientError('Invalid code', 'PAIRING_CODE_INVALID', 404)
      return { clientName: 'Fixture pairing program', credentialExpiresAt: '2027-01-01T10:00:00Z',
        requestedScopes: ['boards_read', 'boards_write', 'documents_read', 'documents_write',
          'coding_sessions_read', 'coding_sessions_execute'] }
    }
    if (path === '/api/v1/integrations/mcp/agent-access/credentials') return { credentials: [] }
    throw new Error(`Unhandled ${path}`)
  },
  postPage: async (path: string, body: { spaceId: string; cursor?: string }) => {
    calls.push({ path, body })
    if (path !== '/api/v1/knowledge/search' || body.spaceId !== id(502)) throw new Error('Wrong selected team scope')
    return { data: [{ page: { id: id(body.cursor ? 602 : 601), title: body.cursor ? 'More selected reply' : 'Selected reply',
      kind: 'document', spaceId: id(502), status: 'draft', summary: 'Reusable response' }, snippet: '' }],
    meta: { nextCursor: body.cursor ? null : 'more' } }
  },
  post: async (path: string, body: Record<string, unknown>) => {
    calls.push({ path, body })
    if (path === '/api/v1/integrations/apps/custom') {
      if (String(body.url).length >= 3) {
        throw new ApiClientError('App server discovery failed', 'SERVER_INVALID', 400)
      }
      throw new ApiClientError('Invalid request payload', 'VALIDATION_ERROR', 400,
        { fieldErrors: { url: ['Invalid URL'] } })
    }
    if (failed) throw new ApiClientError('Unavailable', 'UNAVAILABLE', 503)
    if (path === '/api/v1/integrations/mcp/agent-access/decide') return { approved: body.approve }
    if (path === '/api/v1/workflows/policy/rules') {
      const row = { ...rules[1]!, ...body, id: id(100) }; rules.unshift(row as typeof rules[number]); return row
    }
    if (path === '/api/v1/billing-platform/platform/announcements/news') {
      const row = { ...articles[0]!, ...body, id: id(100) }
      articles.unshift(row as typeof articles[number]); return row
    }
    if (path === `/api/v1/tasks/projects/${id(801)}/iterations`) {
      const row = { id: id(700), projectId: id(801), ...body, goal: null, status: 'planned',
        startDate: null, endDate: null, capacity: null, position: 0, completedAt: null,
        taskCount: 0, pointsTotal: 0, pointsDone: 0 }; iterations.push(row); return row
    }
    if (path === `/api/v1/knowledge/spaces/${id(502)}/pages`) return {
      id: id(610), spaceId: id(502), title: body.title,
      latestVersion: { id: id(611), body: body.body },
    }
    if (path === `/api/v1/knowledge/pages/${id(610)}/publish`) {
      if (body.expectedVersionId !== id(611)) throw new Error('Publish must pin the owner-written version')
      return { id: id(610), spaceId: id(502), status: 'published', latestVersion: { id: id(611) } }
    }
    if (path === '/api/auth/password') return { ok: true }
    throw new Error(`Unhandled ${path}`)
  },
  // The banner and an existing article save as they change, each write the whole record.
  put: async (path: string, body: Record<string, unknown>) => {
    calls.push({ path, body })
    if (path === '/api/v1/billing-platform/platform/announcements/banner') {
      return { id: id(950), active: false, linkUrl: null, text: '', ...body, revision: '1', updatedAt: stamp }
    }
    const article = articles.find((row) => path === `/api/v1/billing-platform/platform/announcements/news/${row.id}`)
    if (article) return Object.assign(article, body, { publishedAt: body.published ? stamp : null })
    throw new Error(`Unhandled ${path}`)
  },
} as unknown as ApiClient
const session = { token: null, me: { user: { id: id(900), roleIds: ['owner'], superAdmin: true },
  auth: { providerType: 'local-bootstrap' },
  context: { organizationId: id(901), projectId: id(801), teamId: id(902) } } } as never
const query = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
Object.assign(window, { formsFixture: { calls, allowWrite: () => { failed = false },
  refreshAnnouncements: (status: number) => {
    newsReadFailure = status
    return query.invalidateQueries({ queryKey: announcementKeys.operator })
  },
  saved: () => ({ customApps: customApps.length, rules: rules.length, articles: articles.map((row) => row.title) }) } })
const TrackLocation = () => {
  useTrackLocationKey()
  const navigate = useNavigate()
  Object.assign(window, { navigateFixture: navigate })
  return null
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={query}><ApiClientProvider client={['contacts', 'todos', 'workflow'].includes(surface) ? footerClient : client}><AuthSessionContext.Provider value={session}>
    <BrowserRouter><TrackLocation /><LocalBackProvider><ShakeFeedbackProvider>
      <div className="admin-frame" style={{ height: '100dvh' }}>
        {['contacts', 'todos', 'workflow'].includes(surface) ? <FooterSurface surface={surface} /> : surface === 'backlog' ? <ProjectBacklogTab projectId={id(801)} /> : surface === 'news' ? <AnnouncementsPage /> : surface === 'security' ? <SecurityPage />
          : surface === 'custom-app' ? <CustomAppDialog onAdded={() => undefined} onClose={() => undefined} open />
            : surface === 'pricing' ? <PricingDialog onClose={() => undefined} open replacing={null} serial={1} />
          : surface === 'focus' ? <FocusSurfaces />
          : surface === 'replies' ? <CommsSavedRepliesPage /> : <PolicyPage />}
      </div>
    </ShakeFeedbackProvider></LocalBackProvider></BrowserRouter>
  </AuthSessionContext.Provider></ApiClientProvider></QueryClientProvider>,
)
