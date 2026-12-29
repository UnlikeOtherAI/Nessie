import { useLocation } from 'react-router-dom'
import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { KnowledgeDirectoryPageSchema, KnowledgeSpaceResponseSchema, WorkbookProgressUpdateSchema } from '@nessie/schemas'
import { FileNodeViewer } from '../../src/components/features/knowledge/FileNodeViewer'
import { KnowledgeProvider } from '../../src/components/features/knowledge/KnowledgeProvider'
import { useKnowledgePage } from '../../src/facades/knowledge/hooks'
import { client as taskSetClient } from '../task-sets/transport'
import { TaskSetCreatePage } from '../../src/pages/TaskSetCreatePage'

const ids = { page: '10000000-0000-4000-8000-000000000020', space: '10000000-0000-4000-8000-000000000021',
  version: '10000000-0000-4000-8000-000000000022', progress: '10000000-0000-4000-8000-000000000023',
  otherSpace: '10000000-0000-4000-8000-000000000024', otherProgress: '10000000-0000-4000-8000-000000000025' }
const scene = new URLSearchParams(location.search).get('scene') ?? 'unlinked'
let linked = ['linked', 'link-switch', 'named-first', 'unavailable', 'download-pending', 'download-error',
  'unlink-error', 'link-conflict'].includes(scene)
let revision = linked ? 1 : 0
let target = ids.progress
let failures = scene === 'error' ? 1 : 0
let linkFailures = ['link-error', 'link-switch', 'unlink-error'].includes(scene) ? 1 : 0
const writes: unknown[] = []
const worksheets: (string | null)[] = []
const ranges: { sheet: string | null; firstRow: number; limit: number }[] = []
let release: (() => void) | undefined
const firstWrite = scene === 'link-switch' && new URLSearchParams(location.search).has('hold')
  ? new Promise<void>(resolve => { release = resolve }) : undefined
if (['link-switch', 'named-first', 'unavailable', 'error', 'unlink-error', 'link-conflict'].includes(scene)) {
  Object.assign(window, { workbookFixture: { writes, worksheets, ranges, release: () => release?.() } })
}
const now = '2026-10-25T20:00:00Z'
const space = KnowledgeSpaceResponseSchema.parse({
  id: ids.space, name: 'Sales', description: null, metadata: null, createdBy: 'viewer',
  organizationId: '10000000-0000-4000-8000-000000000099', projectId: '10000000-0000-4000-8000-000000000098',
  ownerAgentId: null, writeRestricted: false, memberUserIds: [], memberAgentIds: [], deletedAt: null,
  createdAt: now, updatedAt: now, visibility: 'organization', sensitivityTier: 'normal',
  canWrite: true, canManageAccess: false, sourceRef: 'fixture:sales', visibilityReason: 'fixture', policyChainTrace: [],
})
const otherSpace = { ...space, id: ids.otherSpace, name: 'Operations', sourceRef: 'fixture:operations' }
const spaces = scene === 'link-switch' ? [space, otherSpace] : [space]
const page = () => ({ id: ids.page, spaceId: ids.space, title: 'Hospitality companies.xlsx',
  summary: null, kind: 'file', documentRole: 'knowledge', parentPageId: null, position: 0, status: 'published',
  labels: [], metadata: linked ? { workbookProgress: { sourceVersionId: ids.version, sheet: 'outlets', progressPageId: target } } : {},
  revision, createdBy: 'viewer', createdAt: now, updatedAt: now,
  latestVersion: { id: ids.version, pageId: ids.page, versionNumber: 1, body: null, bodyRef: null,
    attachmentId: ids.version, sourceContentHash: null, authorType: 'user', authorId: 'viewer', createdAt: now,
    basisScopes: [], disclosureSources: [], trust: 'unverified_import', origin: 'user_authored', changeComment: null },
  publishedVersionId: null, publishedVersion: null, childPageIds: [],
  organizationId: space.organizationId, projectId: space.projectId,
  taskId: null, deletedAt: null, visibility: 'organization', sensitivityTier: 'normal',
  sourceRef: 'fixture', visibilityReason: 'fixture', policyChainTrace: [],
})
const ledger = (id: string, spaceId: string, title: string, versionId: string) => ({
  ...page(), id, spaceId, title, kind: 'spreadsheet', metadata: {},
  latestVersion: { ...page().latestVersion, id: versionId, pageId: id, attachmentId: versionId },
})
const progressPage = ledger(ids.progress, ids.space, 'Sales research progress', '10000000-0000-4000-8000-000000000026')
const otherProgress = ledger(ids.otherProgress, ids.otherSpace, 'Operations research progress',
  '10000000-0000-4000-8000-000000000027')

const response = (path: string) => {
  if (path.includes('/workbook?')) {
    const query = new URLSearchParams(path.split('?')[1])
    worksheets.push(query.get('sheet'))
    const sheet = query.get('sheet') ?? 'outlets'
    const first = Number(query.get('firstRow') ?? 1)
    const limit = Number(query.get('limit') ?? 25)
    ranges.push({ sheet: query.get('sheet'), firstRow: first, limit })
    if (failures-- > 0) throw new ApiClientError('Temporary preview refusal', 'WORKBOOK_PREVIEW_FAILED', 503)
    const sheets = [{ name: 'outlets', rows: 73580, columns: 147 },
      ...(scene === 'named-first' ? [{ name: 'first', rows: 3, columns: 2 }] : []),
      { name: 'Documentation', rows: 3, columns: 2 }, { name: 'Empty', rows: null, columns: null }]
    if (!sheets.some(candidate => candidate.name === sheet)) {
      throw new ApiClientError('Missing worksheet', 'invalid_mapping', 400)
    }
    const count = sheet === 'outlets' ? 73580 : sheet === 'Empty' ? 0 : 3
    const width = sheet === 'outlets' ? 147 : 2
    const selected = target === ids.otherProgress ? otherProgress : progressPage
    const rows = Array.from({ length: Math.max(0, Math.min(limit, count - first + 1)) }, (_, index) => {
      const number = first + index
      return { number, cells: Array.from({ length: width }, (_, column) => number === 1
        ? column === 0 ? 'sharpgrid_id' : column === 1 ? 'premise_name' : `column_${column + 1}`
        : column === 0 ? (sheet === 'first' ? `Branch ${number}` : `CZ_${number}`)
          : column === 1 ? `Hospitality company ${number}` : `Value ${column + 1}`),
      ...(linked && number > 1 && sheet === 'outlets' && scene !== 'unavailable' ? { progress: {
        status: number === 3 ? 'Completed' : 'Not started', fields: number === 3 ? {
          'CRM record URL': 'https://crm.example.test/company-3',
          'Research dossier URL': `/knowledge-base/spaces/${ids.space}/items/${ids.progress}`,
        } : {},
      } } : {}) }
    })
    return { sheet, sheets,
    rows, hasMore: first + limit <= count, keyColumn: sheet === 'outlets' ? 0 : undefined,
    progress: linked && sheet === 'outlets' ? scene === 'unavailable' ? { state: 'unavailable' } : {
      state: 'ready', pageId: selected.id, spaceId: selected.spaceId, versionId: selected.latestVersion.id, title: selected.title,
    } : { state: 'none' } }
  }
  if (path.split('?')[0] === '/api/v1/knowledge/spaces') return { data: spaces, pagination: { total: spaces.length, limit: 25,
    offset: 0, page: 1, pageSize: 25, pageCount: 1, nextCursor: null, prevCursor: null } }
  if (path === `/api/v1/knowledge/spaces/${ids.space}`) return space
  if (path.startsWith(`/api/v1/knowledge/spaces/${ids.space}/page`)) return [page(), progressPage]
  if (scene === 'link-switch' && path === `/api/v1/knowledge/spaces/${ids.otherSpace}/page-summaries`) return [otherProgress]
  if (path === `/api/v1/knowledge/directory/pages/${ids.page}`) return KnowledgeDirectoryPageSchema.parse({
    page: page(), listInSpace: true, shared: null, home: {
      spaceId: ids.space, spaceName: space.name, rootKind: 'shared', projectId: null, projectName: null,
      ownerAgentId: null, parentPath: [],
    },
  })
  if (path === `/api/v1/knowledge/pages/${ids.page}`) return page()
  if (path === `/api/v1/knowledge/pages/${ids.progress}`) return progressPage
  if (/\/(annotations|attachments|comments|labels)(\?|$)/.test(path)) return []
  if (path.includes('/versions')) return [page().latestVersion]
  if (path === '/api/v1/tasks/projects') return []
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
  if (path === `/api/v1/knowledge/pages/${ids.page}/workbook-progress`) {
    const update = WorkbookProgressUpdateSchema.parse(body)
    writes.push(update)
    if (firstWrite && writes.length === 1) await firstWrite
    if (scene === 'link-conflict') {
      throw new ApiClientError('The file changed', 'KNOWLEDGE_PAGE_REVISION_CONFLICT', 409)
    }
    if (linkFailures-- > 0) throw new ApiClientError('Temporary fixture save refusal', 'WORKBOOK_PROGRESS_FAILED', 503)
    if (update.sourceVersionId !== ids.version || update.expectedRevision !== revision
      || (update.progressPageId && ![ids.progress, ids.otherProgress].includes(update.progressPageId))) {
      throw new Error('Unexpected workbook progress target or revision')
    }
    linked = Boolean(update.progressPageId)
    target = update.progressPageId ?? ids.progress
    revision++
    return page()
  }
  return taskSetClient.post(path, body)
}
export const workbookClient = { ...taskSetClient, get, post, getPage: async (path: string) => {
  if (path.split('?')[0] === '/api/v1/knowledge/spaces') return { data: spaces, meta: {
    limit: 25, total: spaces.length, hasMore: false, nextCursor: null, prevCursor: null,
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
