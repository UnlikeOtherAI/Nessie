import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import type { SystemToolFeedbackReport } from '@nessie/schemas'
import { ToolFeedbackView, ToolFeedbackDetailView } from '../../src/components/features/tool-feedback/ToolFeedbackView'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

export const words = {
  title: 'System tool feedback', description: 'Procedures that agents found hard to discover or use in Nessie.',
  superusersOnly: 'Only installation superusers can read these reports.', search: 'Search by meaning',
  searchPlaceholder: 'For example: connect an app', tool: 'System tool', toolPlaceholder: 'Exact tool name',
  indexing: 'Search readiness', all: 'All reports', indexed: 'Searchable', pending: 'Waiting for indexing',
  failed: 'Indexing will retry', sort: 'Sort', newest: 'Newest first', oldest: 'Oldest first', similarity: 'Closest meaning first',
  report: 'Procedure issue', reported: 'Reported', match: 'Similarity', empty: 'No procedure issues reported yet.',
  emptyFiltered: 'No reports match these filters.', open: 'Open report', voiceSessionId: 'Voice session ID',
  searchText: 'Search text within this group',
  loadError: 'Could not load reports. Try again.', semanticUnavailable: 'Meaning search is unavailable. Text search still works; groups require searchable reports.',
  indexingExplanation: 'Searchable reports can be grouped by meaning. Waiting reports are queued; failed indexing retries automatically.',
  groupOf: 'Similar procedure issues to', allReports: 'All reports',
  groupExplanation: 'Groups use a similarity score of 0.70 or higher. Each incident remains a separate report.',
  showGroup: 'Show similar issues', expected: 'What should have been clear', discovered: 'What the agent discovered',
  effort: 'Wasted effort', suggestedFix: 'Suggested improvement', provenance: 'Report source',
  provenanceExplanation: 'Agents report generic procedures here. Nessie attaches the source IDs.',
  teamId: 'Team ID', userId: 'User ID', agentId: 'Agent ID', runId: 'Run ID', organizationId: 'Organisation ID',
  noRequester: 'No requesting user', loading: 'Loading report…',
  notApplicable: 'Not applicable', noTeam: 'No selected team',
}
export const id = (n: number) => `70000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const sample: SystemToolFeedbackReport = {
  id: id(1), organizationId: id(2), teamId: id(3), agentId: id(4), userId: id(5), runId: id(6), voiceSessionId: null,
  title: 'App connection instructions did not name the next step',
  expected: 'The app search result should explain how to offer a private connection form.',
  discovered: 'Use app_connect_request with the catalogue entry returned by app_search.',
  effort: 'Four unnecessary catalogue lookups before discovering the connection tool.',
  tools: ['app_search', 'app_connect_request'], suggestedFix: 'Add the next connection step to app_search results.',
  createdAt: '2026-10-12T10:00:00Z', embeddingStatus: 'indexed', embeddingModel: 'fixture', similarity: null,
}
const scenario = new URLSearchParams(location.search).get('state') ?? 'returning'
const Fixture = () => {
  const [detail, setDetail] = useState(scenario === 'detail')
  const [group, setGroup] = useState(scenario === 'group')
  const [filters, setFilters] = useState({ query: '', tool: '', status: 'all',
    sort: scenario === 'group' ? 'similarity' : 'newest', page: 1, limit: 25 })
  const rows = scenario === 'empty' ? [] : [sample, { ...sample, id: id(7),
    title: 'The connection form was hard to find after app discovery', similarity: group ? 0.89 : null },
    { ...sample, id: id(8), title: 'MCP transport instructions omitted how to check the connection',
      tools: ['connector_instance_create', 'connector_instance_probe'], embeddingStatus: 'failed' as const }]
  const shown = group ? rows.filter((row) => row.similarity !== null && row.similarity >= 0.7) : rows
  return <LocalBackProvider><main className="h-screen bg-[color:var(--main)] text-[color:var(--tx)]">
    {detail ? <ToolFeedbackDetailView words={words} report={sample} preview onBack={() => setDetail(false)}
      onGroup={() => { setGroup(true); setFilters({ ...filters, sort: 'similarity' }); setDetail(false) }} />
      : <ToolFeedbackView words={words} reports={shown} total={scenario === 'paged' ? 67 : shown.length} filters={filters}
        onChange={(next) => setFilters({ ...filters, ...next })} onOpen={() => setDetail(true)}
        groupTitle={group ? sample.title : undefined} onClearGroup={() => setGroup(false)}
        semanticAvailable={scenario !== 'unavailable'} error={scenario === 'error'}
        permitted={scenario !== 'denied'} loading={scenario === 'loading'} />}
  </main></LocalBackProvider>
}
await initializeLocalization()
const root = document.getElementById('root')
if (!root) throw new Error('Fixture root missing')
createRoot(root).render(<RouterProvider router={createMemoryRouter([{ path: '*', element: <Fixture /> }], {
  initialEntries: ['/admin/advanced/tool-feedback'],
})} />)
