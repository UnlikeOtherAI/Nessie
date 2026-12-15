import type { ApiClient } from '@nessie/client-core'
import { useNavigate } from 'react-router-dom'
import { CommsContactsPage } from '../../src/pages/comms/CommsContactsPage'
import { AgentTodosTab } from '../../src/components/features/agents/todos/AgentTodosTab'
import { WorkflowInstallationDetail } from '../../src/components/features/workflows/WorkflowInstallationDetail'
import { ColumnBrowserColumn } from '../../src/components/shared/column-browser/ColumnBrowserColumn'
import { PaginationFooter } from '../../src/components/shared/PaginationFooter'
import { usePagedList } from '../../src/facades/pagination/usePagedList'
import type { AgentRecord, WorkflowInstallationRecord, WorkflowRunRecord } from '../../src/lib/api-client'

const id = (i: number) => `90000000-0000-4000-8000-${String(i).padStart(12, '0')}`
const stamp = '2026-10-02T10:00:00Z'
const contact = (i: number) => ({ id: id(i), teamId: id(902), label: `Contact ${i}`, seed: id(i),
  providers: [], channels: [], identityCount: 1, recordLink: null, lifecycle: null, email: null,
  phone: null, openConversations: 0, hasOpenSuggestion: false, lastSeenAt: stamp })
const records = Array.from({ length: 63 }, (_, i) => ({ key: { provider: 'hubspot', orgId: 'org',
  teamId: id(902), recordId: String(i + 1) }, displayName: `Record ${i + 1}`, fetchedAt: stamp, emails: [], phones: [] }))
const contacts = Array.from({ length: 63 }, (_, i) => ({ kind: 'contact', ...contact(i + 1) }))
const todos = Array.from({ length: 63 }, (_, i) => ({ kind: 'todo', todo: { id: id(i + 1),
  title: `Todo ${i + 1}`, updatedAt: stamp, status: 'open', steps: [] } }))
const runs = Array.from({ length: 63 }, (_, i) => ({ id: id(i + 1), status: 'completed',
  createdAt: stamp, startedAt: stamp, finishedAt: stamp, summary: `Run ${i + 1}`, errorMessage: null }))
const suggestions = Array.from({ length: 63 }, (_, i) => ({ id: id(i + 1), kind: 'link', status: 'open',
  teamId: id(902), contact: contact(i + 1), other: null, record: records[i],
  evidence: [{ kind: 'exact_name', identityIds: [id(700), id(701)] }], canAct: false,
  firstSeenAt: stamp, lastEvaluatedAt: stamp, resolution: null, resolvedAt: null }))
const page = (path: string, rows: unknown[]) => {
  const params = new URLSearchParams(path.split('?')[1])
  const limit = Number(params.get('limit') ?? 25)
  const cursor = Number(params.get('cursor') ?? 0)
  const offset = params.get('direction') === 'backward' ? Math.max(0, cursor - limit) : cursor
  return { data: rows.slice(offset, offset + limit), meta: { total: rows.length,
    nextCursor: offset + limit < rows.length ? String(offset + limit) : null,
    prevCursor: offset ? String(offset) : null, hasMore: offset + limit < rows.length } }
}
export const footerClient = {
  getPage: async (path: string) => {
    if (path.startsWith('/api/v1/comms/contacts?')) { const result = page(path, contacts)
      return { data: { rows: result.data, meta: result.meta }, meta: result.meta } }
    if (path.startsWith('/api/v1/comms/customers?')) { const result = page(path, records)
      return { data: { records: result.data, nextCursor: result.meta.nextCursor, scopes: [] }, meta: result.meta } }
    if (path.includes('/todo-items')) return page(path, todos)
    if (path.includes('/runs')) return page(path, runs)
    throw new Error(`Unhandled page ${path}`)
  },
  get: async (path: string) => {
    if (path === '/api/v1/comms/endpoints') return { endpoints: [], availableMailboxes: [] }
    if (path === '/api/v1/comms/crm-authorities') return { catalogEntryId: 'hubspot', teams: [{ id: id(902),
      name: 'Fixture team', externalOrgId: null, externalTeamId: null, canConfigure: false }], authorities: [{
      teamId: id(902), externalOrgId: null, externalTeamId: null, provider: 'hubspot', providerAccountId: null,
      objectType: 'contacts', displayNameAttribute: null, emailAttribute: null, phoneAttribute: null }] }
    if (path.startsWith('/api/v1/comms/contact-suggestions?')) {
      const params = new URLSearchParams(path.split('?')[1]); const size = Number(params.get('limit') ?? 25)
      const n = Number(params.get('page') ?? 1)
      return { rows: suggestions.slice((n - 1) * size, n * size), page: n, pageCount: Math.ceil(63 / size), total: 63 }
    }
    if (path === '/api/v1/agents' || path === '/api/v1/messaging/channels' || path.endsWith('/triggers')) return []
    throw new Error(`Unhandled get ${path}`)
  },
} as unknown as ApiClient
const installation = { id: id(800), active: true, channelId: null, createdAt: stamp,
  updatedAt: stamp, status: 'active', workflowTemplateId: 'template', workflowTemplateVersion: 1 } as WorkflowInstallationRecord
const WorkflowFooter = () => {
  const navigate = useNavigate()
  const list = usePagedList<WorkflowRunRecord>({ preferenceKey: 'workflow-runs',
    path: `/api/v1/workflows/workflow-installations/${installation.id}/runs`,
    paramPrefix: 'runs-', queryKey: ['footer-fixture-runs'] })
  return <ColumnBrowserColumn title="Installation history" footer={<PaginationFooter {...list} />}>
    <WorkflowInstallationDetail canManageTriggers installation={installation} runsList={list}
      onSelectRun={(runId) => { void navigate(`/fixture/run/${runId}`) }} templates={[]} />
  </ColumnBrowserColumn>
}
export const FooterSurface = ({ surface }: { surface: string }) => surface === 'todos'
  ? <AgentTodosTab agent={{ id: id(800), todosEnabled: true } as AgentRecord} />
  : surface === 'workflow' ? <WorkflowFooter /> : <CommsContactsPage />
