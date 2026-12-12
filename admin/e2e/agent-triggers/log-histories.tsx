import { AgentLearningPane } from '../../src/components/features/agents/AgentLearningPane'
import { DashboardVersionsPanel } from '../../src/components/features/dashboards/DashboardVersionsPanel'

const agentId = '60000000-0000-4000-8000-000000000001'
const dashboardId = '60000000-0000-4000-8000-000000000099'
const timestamp = '2026-10-13T09:00:00.000Z'
const records = Array.from({ length: 63 }, (_, index) => ({
  otherAgent: false, recordId: `record-${index}`, revisionId: `revision-${index}`,
  role: 'preference', scope: 'personal', slot: null, state: 'active', text: `Saved preference ${index + 1}`,
}))
const versions = records.map((record, index) => ({
  id: record.recordId, createdAt: new Date(timestamp), summary: `Moved widget ${index + 1}`,
  authorType: 'user', versionNumber: index + 1,
}))

export const logHistoryGet = (url: URL) => {
  if (url.pathname === `/api/v1/agents/${agentId}/memory`) return {
    canChange: false, enabled: true, refusal: null,
    connection: { configured: true, identityReady: true, service: 'https://memory.example.test' },
  }
  return undefined
}

/** Mock transport bounds every request just as the real endpoints do. */
export const logHistoryPage = (url: URL, deliveries: unknown[]) => {
  const limit = Number(url.searchParams.get('limit') ?? 25)
  const cursor = url.searchParams.get('cursor')
  const offset = Number(cursor?.split(':').at(-1) ?? 0)
  const backward = url.searchParams.get('direction') === 'backward'
  const start = backward ? Math.max(0, offset - limit) : offset
  const slice = (rows: unknown[]) => ({ data: rows.slice(start, start + limit), meta: {
    hasMore: start + limit < rows.length, nextCursor: start + limit < rows.length ? `fixture:${start + limit}` : null,
    prevCursor: start > 0 ? `fixture:${start}` : null, total: rows.length,
  } })
  if (url.pathname.endsWith('/history')) return slice(deliveries)
  if (url.pathname === `/api/v1/integrations/dashboards/${dashboardId}/versions`) return slice(versions)
  if (url.pathname === `/api/v1/agents/${agentId}/memories`) {
    const store = url.searchParams.get('store')
    const scope = url.searchParams.get('scope')
    const page = slice(store === 'local' && scope === 'shared' ? [] : records.map((row, index) => ({ ...row, scope,
      text: `${store === 'local' ? 'Saved preference' : 'Learned memory'} ${index + 1}` })))
    return { data: { card: null, nextOffset: page.meta.hasMore ? start + limit : null,
      records: page.data, retrieval: 'list', scope: url.searchParams.get('scope') },
    meta: { hasMore: page.meta.hasMore, nextCursor: page.meta.nextCursor, prevCursor: null } }
  }
  return undefined
}

export const LogHistoryScenario = ({ kind }: { kind: 'memory' | 'dashboard' }) => (
  <div className="flex h-dvh min-h-0 flex-col">
    {kind === 'memory' ? <AgentLearningPane agentId={agentId} /> :
      <DashboardVersionsPanel dashboardId={dashboardId} onClose={() => {}} />}
  </div>
)
