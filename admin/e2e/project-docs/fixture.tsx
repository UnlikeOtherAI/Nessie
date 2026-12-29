import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { KnowledgeDirectoryPageSchema, KnowledgePageSummarySchema, KnowledgeSpaceResponseSchema } from '@nessie/schemas'
import { createPageTools } from '@nessie/site-agent-browser'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom'
import { ProjectDocsTab } from '../../src/pages/project/ProjectDocsTab'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { useNavigationLayout } from '../../src/navigation/mobile-shell'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { PhoneNavigationViewport } from '../../src/layouts/admin-shell/PhoneNavigationViewport'
import { whenStackSettled } from '../../src/navigation/transition-state'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { KnowledgePageRecord, KnowledgeSpaceRecord, SavePageInput } from '../../src/facades/knowledge/hooks'
import { pageCreationContentHash } from '../../src/facades/knowledge/page-creation-recovery-state'
import { siteAgentPageRoots } from '../../src/lib/site-agent-page'
import { activateTeamContent, readTeamContentContext } from '../../src/lib/team-content-context'
import '../../src/styles.css'

// Real project Docs provider, Finder, editor and navigation; only API transport
// is isolated. The paged list intentionally omits the canonical folder.
const projectId = '70000000-0000-4000-8000-000000000001'
const params = new URLSearchParams(location.search)
// A new document is deliberately restored by space and parent. Give each
// manual recovery case its own space and let a tester start another sample
// without deleting the unfinished draft in an earlier one.
let sealMode = params.get('seal')
const sample = params.get('sample') ?? '0'
const slot = sealMode === 'refused' ? 3 : sealMode === 'conflict' ? 4 : 2
const run = slot !== 2 && /^[1-9]\d{0,2}$/.test(sample) ? sample.padStart(3, '0') : '000'
const spaceId = `70000000-0000-4000-8${run}-00000000000${slot}`
let refused = params.get('state') === 'error'
let releaseEnsure: (() => void) | undefined
const ensureReady = params.get('state') === 'pending'
  ? new Promise<void>(resolve => { releaseEnsure = resolve }) : Promise.resolve()
let refuseFolder = ['retry', 'held'].includes(params.get('folder') ?? '')
let refuseRename = params.get('rename') === 'retry'
let releaseFolder: (() => void) | undefined
const folderReady = params.get('folder') === 'held'
  ? new Promise<void>(resolve => { releaseFolder = resolve }) : Promise.resolve()
let refusedPageRead: string | null = null
let releaseSeal: (() => void) | undefined
const sealReady = sealMode === 'retry' || sealMode === 'held'
  ? new Promise<void>(resolve => { releaseSeal = resolve }) : Promise.resolve()
const space = KnowledgeSpaceResponseSchema.parse({
  id: spaceId, name: 'Email decisions', projectId, metadata: { projectDocuments: true },
  canWrite: params.get('state') !== 'readonly', canManageAccess: false,
  memberAgentIds: [], memberUserIds: [], ownerAgentId: null, visibility: 'project',
  organizationId: projectId, teamId: projectId, description: null, writeRestricted: false,
  createdAt: '2026-10-13T12:00:00Z', updatedAt: '2026-10-13T12:00:00Z',
  sensitivityTier: 'normal', createdBy: 'fixture-user', deletedAt: null,
  sourceRef: 'fixture:project-documents', visibilityReason: 'Project readers', policyChainTrace: [],
} satisfies KnowledgeSpaceRecord)
const pages: KnowledgePageRecord[] = []
const summary = (page: KnowledgePageRecord) => KnowledgePageSummarySchema.parse({
  ...page,
  latestVersion: page.latestVersion ? { ...page.latestVersion, body: null, bodyRef: null, changeComment: null } : null,
})
const reads: string[] = []
const receipts = new Map<string, { page: KnowledgePageRecord; creation: {
  key: string; contentHash: string; parentPageId: string | null
  createdRevision: number; createdVersionId: string | null
} }>()
const writes: { path: string; body: unknown; ifMatch?: string }[] = []
type FixturePagePatch = Partial<SavePageInput> & { version?: boolean }
const unexpected = (path: string): never => { throw new Error(`Unexpected fixture request: ${path}`) }
const get = async (path: string) => {
  reads.push(path)
  const route = path.split('?')[0]
  const receiptPrefix = `/api/v1/knowledge/spaces/${spaceId}/page-creations/`
  if (route?.startsWith(receiptPrefix)) {
    const receipt = receipts.get(route.slice(receiptPrefix.length))
    if (!receipt) throw new ApiClientError('No creation receipt', 'KNOWLEDGE_CREATION_NOT_FOUND', 404)
    return receipt
  }
  if (route === `/api/v1/knowledge/spaces/${spaceId}/pages`) return [...pages]
  if (route === `/api/v1/knowledge/spaces/${spaceId}/page-summaries`) return pages.map(summary)
  // A successful write repairs the loaded Finder from this one row. It
  // does not request the full page-summaries list a second time.
  if (route?.startsWith('/api/v1/knowledge/directory/pages/')) {
    const page = pages.find(item => route === `/api/v1/knowledge/directory/pages/${item.id}`)
    if (!page) throw new ApiClientError('Page not found', 'NOT_FOUND', 404)
    const parentPath: { id: string; title: string }[] = []
    let parentId = page.parentPageId
    while (parentId) {
      const parent = pages.find(item => item.id === parentId)
      if (!parent || parentPath.some(item => item.id === parent.id)) return unexpected(route)
      parentPath.unshift({ id: parent.id, title: parent.title })
      parentId = parent.parentPageId
    }
    return KnowledgeDirectoryPageSchema.parse({
      page: summary(page), listInSpace: true, shared: null,
      home: { spaceId, spaceName: space.name, rootKind: 'project', projectId,
        projectName: space.name, ownerAgentId: null, parentPath },
    })
  }
  if (route === `/api/v1/knowledge/spaces/${spaceId}`) return space
  if (route === '/api/v1/knowledge/spaces') return []
  if (route === '/api/v1/tasks/projects') return [{ id: projectId, name: 'Email decisions' }]
  if (route === '/api/v1/agents') return []
  if (route?.startsWith('/api/v1/knowledge/pages/')) {
    const page = pages.find((item) => route === `/api/v1/knowledge/pages/${item.id}`)
    if (page && page.id === refusedPageRead) {
      refusedPageRead = null
      throw new ApiClientError('Page temporarily unavailable', 'FAILED', 503)
    }
    if (page) return page
    return []
  }
  if (route?.endsWith('/document-triggers')) return { reviews: [], canCreate: false }
  return []
}
const client = {
  get,
  getPage: async (path: string) => ({ data: await get(path), meta: { total: 0, hasMore: false } }),
  post: async (path: string, body: SavePageInput, headers?: Record<string, string>) => {
    writes.push({ path, body })
    if (path === `/api/v1/knowledge/projects/${projectId}/documents`) {
      await ensureReady
      if (refused) { refused = false; throw new ApiClientError('Documents unavailable', 'FAILED', 503) }
      return space
    }
    if (path === `/api/v1/knowledge/spaces/${spaceId}/pages`) {
      // Only document drafts use the creation-receipt path. A folder is
      // published immediately, carries no content and has no first version.
      const folder = body.kind === 'folder'
      if (folder && refuseFolder) {
        await folderReady
        refuseFolder = false
        throw new ApiClientError('Folder creation unavailable', 'FAILED', 503)
      }
      const key = headers?.['Idempotency-Key']
      if (!folder && !key) throw new Error('Document creation requires its idempotency key')
      const existing = key ? receipts.get(key) : undefined
      if (existing) return existing.page
      const page = {
        organizationId: projectId, projectId, visibility: 'project', sensitivityTier: 'normal',
        taskId: null, createdBy: projectId, deletedAt: null, revision: 0, childPageIds: [],
        ...body, id: `70000000-0000-4000-8000-${String(pages.length + 10).padStart(12, '0')}`,
        spaceId, kind: body.kind ?? 'document', parentPageId: body.parentPageId ?? null,
        status: folder ? 'published' : 'draft', labels: [], metadata: null, summary: null, position: pages.length,
        latestVersion: folder ? null : {
          id: `71000000-0000-4000-8000-${String(pages.length + 10).padStart(12, '0')}`,
          pageId: `70000000-0000-4000-8000-${String(pages.length + 10).padStart(12, '0')}`,
          body: body.body ?? '', versionNumber: 1, bodyRef: null, attachmentId: null,
          sourceContentHash: null, authorType: 'user' as const, authorId: 'fixture-user',
          changeComment: null, createdAt: '2026-10-13T12:00:00Z',
        },
        publishedVersion: null, publishedVersionId: null,
        createdAt: '2026-10-13T12:00:00Z', updatedAt: '2026-10-13T12:00:00Z',
        sourceRef: 'fixture:page', visibilityReason: 'Project readers', policyChainTrace: [],
      } satisfies KnowledgePageRecord
      pages.push(page)
      if (key) receipts.set(key, { page, creation: {
        key, contentHash: await pageCreationContentHash(body), parentPageId: page.parentPageId,
        createdRevision: page.revision ?? 0, createdVersionId: page.latestVersion?.id ?? null,
      } })
      return page
    }
    if (path === '/api/v1/messaging/alerts/clear') return { count: 0 }
    return unexpected(path)
  },
  patch: async (path: string, body: FixturePagePatch, headers?: Record<string, string>) => {
    const page = pages.find(item => path === `/api/v1/knowledge/pages/${item.id}`)
    if (!page) return unexpected(path)
    writes.push({ path, body, ifMatch: headers?.['If-Match'] })
    if (page.kind === 'folder' && refuseRename) {
      refuseRename = false
      throw new ApiClientError('Rename unavailable', 'FAILED', 503)
    }
    if (body.version && sealMode) {
      const mode = sealMode
      sealMode = null
      await sealReady
      if (mode === 'retry' || mode === 'refused') throw new ApiClientError('Version unavailable', 'FAILED', 503)
      if (mode === 'conflict') {
        pages[pages.indexOf(page)] = { ...page, title: 'Another editor’s revision', revision: (page.revision ?? 0) + 1 }
        refusedPageRead = page.id
        throw new ApiClientError('Page changed', 'KNOWLEDGE_PAGE_REVISION_CONFLICT', 409)
      }
    }
    const latestVersion = page.latestVersion
    const updated = {
      ...page,
      ...body,
      revision: (page.revision ?? 0) + 1,
      latestVersion: latestVersion ? {
        ...latestVersion,
        body: body.body ?? latestVersion.body,
        versionNumber: body.version ? latestVersion.versionNumber + 1 : latestVersion.versionNumber,
      } : null,
    } as KnowledgePageRecord
    pages[pages.indexOf(page)] = updated
    return updated
  },
  delete: unexpected, put: unexpected,
} as unknown as ApiClient
activateTeamContent({ apiOrigin: location.origin, userId: 'fixture-user', organizationId: projectId, teamId: projectId })
let pageEpoch = crypto.randomUUID()
const pageTools = createPageTools({ document, epoch: () => pageEpoch,
  roots: () => siteAgentPageRoots(document), showHelp: () => false, back: () => undefined })
Object.assign(window, { __projectDocsFixture: {
  writes, reads, pages, spaceId, projectId, pageTools, inventoryRoots: () => siteAgentPageRoots(document),
  settled: whenStackSettled,
  contentAdmitted: readTeamContentContext().key !== null,
  releaseEnsure: () => releaseEnsure?.(),
  releaseFolder: () => releaseFolder?.(),
  releaseSeal: () => releaseSeal?.(),
} })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const session = { token: 'isolated-project-docs', me: null } as AuthSessionContextValue
const DocsSurface = () => {
  const current = useLocation()
  const layout = useNavigationLayout()
  return <main className="flex h-screen min-w-0 overflow-clip">
    <PhoneNavigationViewport layout={layout} pathname={current.pathname}>
      <div className="flex h-full min-h-0 flex-col"><ProjectDocsTab projectId={projectId} /></div>
    </PhoneNavigationViewport>
  </main>
}
const router = createMemoryRouter([{
  path: '*',
  element: <LocalBackProvider><PhoneNavigationProvider><ToastProvider>
    <DocsSurface />
  </ToastProvider></PhoneNavigationProvider></LocalBackProvider>,
}], { initialEntries: [
  `/projects/${projectId}/docs?view=${params.get('view') ?? 'columns'}&cursor=unrelated-list-page`,
] })
document.documentElement.dataset.theme = 'nessie'
void initializeLocalization().then(() => createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}><AuthSessionContext.Provider value={session}>
    <ApiClientProvider client={client}><RouterProvider router={router} /></ApiClientProvider>
  </AuthSessionContext.Provider></QueryClientProvider>,
))
