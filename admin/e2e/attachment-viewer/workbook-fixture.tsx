import { useLocation } from 'react-router-dom'
import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { FileNodeViewer } from '../../src/components/features/knowledge/FileNodeViewer'
import { KnowledgeProvider } from '../../src/components/features/knowledge/KnowledgeProvider'
import { useKnowledgePage } from '../../src/facades/knowledge/hooks'
import { client as taskSetClient } from '../task-sets/transport'
import { TaskSetCreatePage } from '../../src/pages/TaskSetCreatePage'

const ids = { page: '10000000-0000-4000-8000-000000000020', space: '10000000-0000-4000-8000-000000000021',
  version: '10000000-0000-4000-8000-000000000022', progress: '10000000-0000-4000-8000-000000000023' }
const scene = new URLSearchParams(location.search).get('scene') ?? 'unlinked'
let linked = ['linked', 'unavailable', 'download-pending', 'download-error'].includes(scene)
let failures = scene === 'error' ? 1 : 0
let linkFailures = scene === 'link-error' ? 1 : 0
const now = '2026-10-25T20:00:00Z'
const page = () => ({ id: ids.page, spaceId: ids.space, title: 'Hospitality companies.xlsx',
  summary: null, kind: 'file', documentRole: 'knowledge', parentPageId: null, position: 0, status: 'published',
  labels: [], metadata: linked ? { workbookProgress: { sourceVersionId: ids.version, sheet: 'outlets', progressPageId: ids.progress } } : {},
  revision: linked ? 1 : 0, createdBy: 'viewer', createdAt: now, updatedAt: now,
  latestVersion: { id: ids.version, pageId: ids.page, versionNumber: 1, body: null, bodyRef: null,
    attachmentId: ids.version, sourceContentHash: null, authorType: 'user', authorId: 'viewer', createdAt: now,
    basisScopes: [], disclosureSources: [], trust: 'unverified_import', origin: 'user_authored', changeComment: null },
  publishedVersionId: null, publishedVersion: null, childPageIds: [],
  organizationId: '10000000-0000-4000-8000-000000000099', projectId: '10000000-0000-4000-8000-000000000098',
  taskId: null, deletedAt: null, visibility: 'organization', sensitivityTier: 'normal',
  sourceRef: 'fixture', visibilityReason: 'fixture', policyChainTrace: [],
})
const space = { id: ids.space, name: 'Sales', description: null, metadata: null, createdBy: 'viewer',
  ownerAgentId: null, writeRestricted: false, memberUserIds: ['viewer'], memberAgentIds: [], deletedAt: null,
  createdAt: now, updatedAt: now, visibility: 'organization', sensitivityTier: 'normal', canWrite: true }
const progressPage = { ...page(), id: ids.progress, title: 'Sales research progress', kind: 'spreadsheet' }

const response = (path: string) => {
  if (path.includes('/workbook?')) {
    if (failures-- > 0) throw new ApiClientError('Temporary preview refusal', 'WORKBOOK_PREVIEW_FAILED', 503)
    const query = new URLSearchParams(path.split('?')[1])
    const sheet = query.get('sheet') ?? 'outlets'
    const first = Number(query.get('firstRow') ?? 1)
    const limit = Number(query.get('limit') ?? 25)
    const count = sheet === 'outlets' ? 73580 : sheet === 'Empty' ? 0 : 3
    const width = sheet === 'outlets' ? 147 : 2
    const rows = Array.from({ length: Math.max(0, Math.min(limit, count - first + 1)) }, (_, index) => {
      const number = first + index
      return { number, cells: Array.from({ length: width }, (_, column) => number === 1
        ? column === 0 ? 'sharpgrid_id' : column === 1 ? 'premise_name' : `column_${column + 1}`
        : column === 0 ? `CZ_${number}` : column === 1 ? `Hospitality company ${number}` : `Value ${column + 1}`),
      ...(linked && number > 1 && sheet === 'outlets' && scene !== 'unavailable' ? { progress: {
        status: number === 3 ? 'Completed' : 'Not started', fields: number === 3 ? {
          'CRM record URL': 'https://crm.example.test/company-3',
          'Research dossier URL': `/knowledge-base/spaces/${ids.space}/items/${ids.progress}`,
        } : {},
      } } : {}) }
    })
    return { sheet, sheets: [{ name: 'outlets', rows: 73580, columns: 147 },
      { name: 'Documentation', rows: 3, columns: 2 }, { name: 'Empty', rows: null, columns: null }],
    rows, hasMore: first + limit <= count, keyColumn: sheet === 'outlets' ? 0 : undefined,
    progress: linked && sheet === 'outlets' ? scene === 'unavailable' ? { state: 'unavailable' } : {
      state: 'ready', pageId: ids.progress, spaceId: ids.space, versionId: ids.version, title: 'Sales research progress',
    } : { state: 'none' } }
  }
  if (path === '/api/knowledge-base/spaces') return { data: [space], pagination: { total: 1, limit: 25,
    offset: 0, page: 1, pageSize: 25, pageCount: 1, nextCursor: null, prevCursor: null } }
  if (path.includes('/api/knowledge-base/spaces?')) return { data: [space], pagination: { total: 1, limit: 25,
    offset: 0, page: 1, pageSize: 25, pageCount: 1, nextCursor: null, prevCursor: null } }
  if (path === `/api/knowledge-base/spaces/${ids.space}`) return space
  if (path.startsWith(`/api/knowledge-base/spaces/${ids.space}/page`)) return [page(), progressPage]
  if (path === `/api/knowledge-base/pages/${ids.page}`) return page()
  if (path === `/api/knowledge-base/pages/${ids.progress}`) return progressPage
  if (/\/(annotations|attachments|comments|labels)(\?|$)/.test(path)) return []
  if (path.includes('/versions')) return [page().latestVersion]
  if (path === '/api/projects') return []
  return undefined
}
const get = async (path: string) => {
  if (path.includes('/workbook?')) {
    if (scene === 'loading') await new Promise(resolve => setTimeout(resolve, 60_000))
    else await new Promise(resolve => setTimeout(resolve, 200))
  }
  const value = response(path)
  return value === undefined ? taskSetClient.get(path) : value
}
const post = async (path: string, body: unknown) => {
  if (path.endsWith('/workbook-progress')) {
    if (linkFailures-- > 0) throw new ApiClientError('Temporary fixture save refusal', 'WORKBOOK_PROGRESS_FAILED', 503)
    linked = Boolean((body as { progressPageId: string | null }).progressPageId)
    return page()
  }
  return taskSetClient.post(path, body)
}
export const workbookClient = { ...taskSetClient, get, post, getPage: async (path: string) => {
  if (path.startsWith('/api/knowledge-base/spaces')) return { data: [space], meta: {
    limit: 25, total: 1, hasMore: false, nextCursor: null, prevCursor: null,
  } }
  return taskSetClient.getPage(path)
} } as unknown as ApiClient

const File = () => {
  const query = useKnowledgePage(ids.page)
  return query.data ? <FileNodeViewer canWrite onOpenHistory={() => undefined} onUploadVersion={() => undefined}
    page={query.data} /> : null
}
export const WorkbookFixture = () => {
  const current = useLocation()
  if (current.pathname.includes('/admin/automations/batch-jobs/new')
    || new URLSearchParams(current.search).get('screen') === 'batch') return <TaskSetCreatePage />
  return <div className="h-dvh"><KnowledgeProvider spaceId={ids.space}><File /></KnowledgeProvider></div>
}
