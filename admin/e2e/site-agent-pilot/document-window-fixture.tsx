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
import { applyPackageDelta, PackageDeltaSchema, type MeResponse } from '@nessie/schemas'
import { linkedWireframe } from '../../../packages/knowledge/test/linked-wireframe-fixture.mjs'
import { createPageTools, siteAgentHostRoots } from '@nessie/site-agent-browser'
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
const documentKind = new URLSearchParams(location.search).get('documentKind')
if (documentKind === 'file') {
  page.kind = 'file'
  page.title = new URLSearchParams(location.search).get('filename') ?? 'Source.txt'
  page.latestVersion = { ...version, body: null, attachmentId: '78000000-0000-4000-8000-000000000034' }
  page.publishedVersion = page.latestVersion
}
if (documentKind === 'package') {
  page.kind = 'package'
  page.latestVersion = { ...version, body: JSON.stringify(linkedWireframe({
    title: 'Window website', home: 'Home', about: 'About', footer: 'Footer',
  })) }
  page.publishedVersion = page.latestVersion
}
activateTeamContent({ apiOrigin: location.origin, ...identity })
let epoch = crypto.randomUUID()
const tools = createPageTools({ document, roots: () => siteAgentHostRoots(document), epoch: () => epoch,
  onCapabilitiesChanged: () => { epoch = crypto.randomUUID() }, back: () => undefined, showHelp: () => false })
Object.assign(window, { __documentWindowFixture: { retireTeamContent, tools,
  saved: (id: string) => {
    page.latestVersion = { ...page.latestVersion!, id, versionNumber: (page.latestVersion?.versionNumber ?? 0) + 1 }
    page.revision = (page.revision ?? 0) + 1
    return structuredClone(page.latestVersion)
  },
} })
const summary = () => ({ ...page,
  latestVersion: { ...page.latestVersion, body: null, bodyRef: null, changeComment: null },
  publishedVersion: { ...page.publishedVersion, body: null, bodyRef: null, changeComment: null } })
const api = { get: async (path: string) => {
  const route = path.split('?')[0] ?? path
  if (route === '/api/site-agent/pilot') return { enabled: true, canTeach: true,
    installationPublicId: '78000000-0000-4000-8000-000000000011', apiOrigin: location.origin, frameOrigin: location.origin }
  if (route === '/api/v1/identity/users') return [{ id: identity.userId, displayName: 'Window owner', email: 'owner@example.test', roleIds: ['owner'] }]
  if (route === '/api/v1/agents') return []
  if (route === `/api/v1/knowledge/spaces/${spaceId}`) return space
  if (route === `/api/v1/knowledge/spaces/${spaceId}/page-summaries`) return [summary()]
  if (route === `/api/v1/knowledge/pages/${pageId}`) return structuredClone(page)
  if (route === `/api/v1/knowledge/directory/pages/${pageId}`) return { page: summary(),
    listInSpace: true, shared: null, home: { spaceId, spaceName: space.name, rootKind: 'project',
      projectId: page.projectId, projectName: 'Fixture project', ownerAgentId: null, parentPath: [] } }
  if (route === `/api/v1/knowledge/pages/${pageId}/versions`) return [page.latestVersion!, version]
  if (route.startsWith(`/api/v1/knowledge/pages/${pageId}/`)
    && /\/(comments|attachments|backlinks|annotations|notes)$/.test(route)) return []
  if (route === `/api/v1/knowledge/pages/${pageId}/steps`) return { undo: null, redo: null }
  if (route === `/api/v1/knowledge/pages/${pageId}/live-draft`) return { draft: null }
  throw new Error(`Unexpected document-window fixture read: ${path}`)
}, patch: async (path: string, input: unknown) => {
  if (path !== `/api/v1/knowledge/pages/${pageId}/package`) throw new Error('Unexpected document-window fixture write')
  const delta = PackageDeltaSchema.parse(input)
  if (delta.revision !== page.revision) throw new Error('Package revision conflict')
  const content = JSON.parse(page.latestVersion!.body!)
  page.latestVersion = { ...page.latestVersion!, id: crypto.randomUUID(),
    body: JSON.stringify(applyPackageDelta(content, delta)) }
  page.revision = delta.revision + 1
  return structuredClone(page)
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
