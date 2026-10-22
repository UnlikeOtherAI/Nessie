import { ApiClientProvider, createApiClient, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent, retireTeamContent } from '../../src/lib/team-content-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { DocumentWindowPage } from '../../src/pages/DocumentWindowPage'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import type { KnowledgePageRecord, KnowledgeSpaceRecord } from '../../src/facades/knowledge/hooks'
import type { MeResponse } from '@nessie/schemas'
import '../../src/styles.css'

const identity = { userId: '78000000-0000-4000-8000-000000000004',
  organizationId: '78000000-0000-4000-8000-000000000001', teamId: '78000000-0000-4000-8000-000000000003' }
const spaceId = '78000000-0000-4000-8000-000000000031'
const pageId = '78000000-0000-4000-8000-000000000032'
const versionId = '78000000-0000-4000-8000-000000000033'
const now = '2026-10-21T00:00:00.000Z'
const space: KnowledgeSpaceRecord = {
  id: spaceId, name: 'Window documents', description: null, projectId: identity.teamId,
  organizationId: identity.organizationId, teamId: identity.teamId, visibility: 'team',
  sensitivityTier: 'normal', canWrite: true, canManageAccess: false, writeRestricted: false,
  ownerAgentId: null, metadata: null, memberAgentIds: [], memberUserIds: [], createdBy: identity.userId,
  deletedAt: null, sourceRef: 'fixture:document-window', visibilityReason: 'Selected team',
  policyChainTrace: [], createdAt: now, updatedAt: now,
}
const version = { id: versionId, pageId, versionNumber: 1, body: 'A document opened in its own window.',
  bodyRef: null, attachmentId: null, sourceContentHash: null, authorType: 'user' as const,
  authorId: identity.userId, changeComment: null, createdAt: now }
const page: KnowledgePageRecord = {
  id: pageId, spaceId, title: 'Window document', summary: null, kind: 'document', metadata: null,
  parentPageId: null, position: 0, status: 'published', labels: [], latestVersion: version,
  publishedVersion: version, publishedVersionId: versionId, childPageIds: [], revision: 0,
  organizationId: identity.organizationId, projectId: identity.teamId, visibility: 'team',
  sensitivityTier: 'normal', taskId: null, createdBy: identity.userId, deletedAt: null,
  sourceRef: 'fixture:document-window', visibilityReason: 'Selected team', policyChainTrace: [],
  createdAt: now, updatedAt: now,
}
activateTeamContent({ apiOrigin: location.origin, ...identity })
Object.assign(window, { __documentWindowFixture: { retireTeamContent } })
const summary = { ...page, latestVersion: { ...version, body: null, bodyRef: null, changeComment: null },
  publishedVersion: { ...version, body: null, bodyRef: null, changeComment: null } }
const api = { get: async (path: string) => {
  const route = path.split('?')[0] ?? path
  if (route === '/api/site-agent/pilot') return { enabled: true, canTeach: true,
    installationPublicId: '78000000-0000-4000-8000-000000000011', apiOrigin: location.origin, frameOrigin: location.origin }
  if (route === '/api/users') return [{ id: identity.userId, displayName: 'Window owner', email: 'owner@example.test', roleIds: ['owner'] }]
  if (route === '/api/agents') return []
  if (route === `/api/knowledge-base/spaces/${spaceId}`) return space
  if (route === `/api/knowledge-base/spaces/${spaceId}/page-summaries`) return [summary]
  if (route === `/api/knowledge-base/pages/${pageId}`) return page
  if (route === `/api/knowledge-base/pages/${pageId}/versions`) return [version]
  if (route.startsWith(`/api/knowledge-base/pages/${pageId}/`)
    && /\/(comments|attachments|backlinks|annotations|notes)$/.test(route)) return []
  throw new Error(`Unexpected document-window fixture read: ${path}`)
}, post: createApiClient({ baseUrl: location.origin, token: 'fixture-grant-source-token' }).post,
} as unknown as ApiClient
const session = { token: 'document-window-session', sessionState: 'authenticated', readCurrentAccountSlot: () => null,
  me: { context: { organizationId: identity.organizationId, projectId: identity.teamId, teamId: identity.teamId },
    user: { id: identity.userId, roleIds: ['owner'], superAdmin: false, preferences: {} } } as MeResponse } as AuthSessionContextValue
const router = createBrowserRouter([{ path: '/documents/:spaceId/:pageId', element: <DocumentWindowPage /> }])
document.documentElement.dataset.theme = 'nessie'
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthSessionContext.Provider value={session}><ApiClientProvider client={api}>
      <LocalBackProvider><ToastProvider><RouterProvider router={router} /></ToastProvider></LocalBackProvider>
    </ApiClientProvider></AuthSessionContext.Provider>
  </QueryClientProvider>,
)
