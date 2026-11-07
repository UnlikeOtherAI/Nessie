import { ApiClientError } from '@nessie/client-core'
import type { KnowledgePageSummary, KnowledgeRootSpace, TaskLinkedDocument } from '@nessie/schemas'

const id = (value: number) => `71000000-0000-4000-8000-${String(value).padStart(12, '0')}`
const SPACE = id(1)
const PRIVATE = id(2)
const PROJECT = '10000000-0000-4000-8000-000000000002'
const ORG = '10000000-0000-4000-8000-000000000001'

export const createDocumentLinksFixture = (taskId: string, params: URLSearchParams,
  addCopy: (page: { id: string; kind: string; spaceId: string; status: string; title: string }) => void) => {
  const page = (value: number, title: string, spaceId: string, kind: 'document' | 'folder' | 'spreadsheet'): KnowledgePageSummary => ({
    id: id(value), title, spaceId, kind, organizationId: ORG, projectId: PROJECT,
    summary: null, metadata: null, parentPageId: null, position: value, status: 'draft', labels: [],
    latestVersion: null, publishedVersion: null, publishedVersionId: null, childPageIds: [], revision: 0,
    visibility: spaceId === PRIVATE ? 'private' : 'organization', sensitivityTier: 'normal', taskId: null,
    createdBy: '20000000-0000-4000-8000-000000000001', deletedAt: null,
    createdAt: '2026-11-05T09:00:00.000Z', updatedAt: '2026-11-05T09:00:00.000Z',
    sourceRef: 'fixture', visibilityReason: 'fixture', policyChainTrace: [],
  })
  const pages = [page(11, 'Team handbook', SPACE, 'document'), page(12, 'Release notes', SPACE, 'folder'),
    page(13, 'Project forecast', SPACE, 'spreadsheet'), page(21, 'Customer research', PRIVATE, 'folder')]
  pages.push({ ...page(14, 'November release', SPACE, 'document'), parentPageId: id(12) })
  const links: TaskLinkedDocument[] = []
  let failCopy = params.has('copyFail')
  let failLink = params.has('linkFail')
  let failQueued = params.has('queuedFail')
  let transferAttempt = 0
  let queuedCopy: typeof pages[number] | undefined
  let progressReads = 0
  const linkPath = `/api/knowledge-base/tasks/${taskId}/links`
  const spaces = [{ id: SPACE, name: 'Team knowledge', projectId: PROJECT, visibility: 'organization', canWrite: false },
    { id: PRIVATE, name: 'My Documents', projectId: PROJECT, visibility: 'private' }]
  const root = (spaceId: string): KnowledgeRootSpace => ({ spaceId, projectId: PROJECT,
    name: spaceId === PRIVATE ? 'My Documents' : 'Team knowledge',
    visibility: spaceId === PRIVATE ? 'private' : 'organization', ownerAgentId: null,
    projectName: null, canWrite: false, canManageAccess: false, writeRestricted: false,
    updatedAt: '2026-11-05T09:00:00.000Z' })
  const handles = (path: string) => path.startsWith(linkPath) || path.startsWith('/api/knowledge-base/spaces')
    || path.startsWith('/api/knowledge-base/transfers') || path === '/api/knowledge-base/shared-with-me'
    || path === '/api/knowledge-base/root' || path.startsWith('/api/knowledge-base/pages/')
  const get = (path: string) => {
    if (path === linkPath) return structuredClone(links)
    if (path === '/api/knowledge-base/spaces') return spaces
    if (path === '/api/knowledge-base/root') return { myDocuments: root(PRIVATE),
      projects: [], shared: [root(SPACE)], agentHomes: [], agentHomesTruncated: false,
      sharedTruncated: false, sharedWithMeCount: 0 }
    if (path === '/api/knowledge-base/shared-with-me') return []
    if (path.startsWith('/api/knowledge-base/pages/')) {
      const selected = pages.find((entry) => entry.id === path.split('/')[4])
      if (path.endsWith('/directory')) return selected ?? null
      if (path.split('/').length > 5) return []
      return selected ? { ...selected, latestVersion: { id: id(90), versionNumber: 1,
        body: '<p>Current handbook content from the linked document.</p>', createdAt: selected.createdAt,
        authorId: selected.createdBy, authorType: 'user', origin: 'user_authored', changeComment: null,
        bodyRef: null, attachmentId: null, sourceContentHash: null, trust: 'explicitly_confirmed' } } : null
    }
    if (path.startsWith('/api/knowledge-base/transfers/')) {
      const done = ++progressReads > 1
      if (done && failQueued) {
        failQueued = false
        queuedCopy = undefined
        return { transferId: id(99 + transferAttempt), operation: 'copy', status: 'failed',
          done: 0, total: 2, error: 'Copy failed' }
      }
      if (done && queuedCopy) { addCopy(queuedCopy); queuedCopy = undefined }
      return { transferId: id(99 + transferAttempt), operation: 'copy', status: done ? 'done' : 'running',
        done: done ? 2 : 1, total: 2, error: null }
    }
    const spaceId = path.split('/')[4]
    if (path.endsWith('/page-summaries')) return pages.filter((entry) => entry.spaceId === spaceId)
    return spaces.find((entry) => entry.id === spaceId)
  }
  const mutate = (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'DELETE') {
      const index = links.findIndex((entry) => entry.pageId === path.split('/').at(-1))
      if (index >= 0) links.splice(index, 1)
      return { removed: true }
    }
    if (path === linkPath) {
      if (failLink) { failLink = false; throw new ApiClientError('Please retry linking this document', 'INTERNAL', 500) }
      const selected = pages.find((entry) => entry.id === body?.pageId)!
      if (selected.spaceId === PRIVATE) return { status: 'copy_required', destination: { spaceId: SPACE, parentPageId: null, taskId } }
      if (!links.some((entry) => entry.pageId === selected.id)) links.push({ pageId: selected.id,
        page: params.has('unavailable') ? null : selected })
      return { status: 'linked' }
    }
    if (failCopy) { failCopy = false; throw new ApiClientError('Storage is full', 'STORAGE_QUOTA_EXCEEDED', 507) }
    const sourceId = (body?.pageIds as string[])[0]
    const source = pages.find((entry) => entry.id === sourceId)!
    const copied = { ...source, id: id(81), spaceId: SPACE }
    if (params.has('queued')) {
      transferAttempt += 1
      progressReads = 0
      queuedCopy = copied
      return { status: 'queued', operation: 'copy', transferId: id(99 + transferAttempt), descendants: 1 }
    }
    addCopy(copied)
    return { status: 'done', operation: 'copy', pages: [{ sourcePageId: source.id, pageId: copied.id }], descendants: 1, sharesEnded: 0 }
  }
  return { handles, get, mutate }
}
