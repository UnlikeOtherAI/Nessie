import type { SystemToolFeedbackReport } from '@nessie/schemas'

export const id = (n: number) => `70000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const sample: SystemToolFeedbackReport = {
  id: id(1), organizationId: id(2), teamId: id(3), agentId: id(4), userId: id(5), runId: id(6), voiceSessionId: null,
  title: 'App connection instructions did not name the next step',
  expected: 'The app search result should explain how to offer a private connection form.',
  discovered: 'Use app_connect_request with the catalogue entry returned by app_search.',
  effort: 'Four unnecessary catalogue lookups before discovering the connection tool.',
  tools: ['app_search', 'app_connect_request'], suggestedFix: 'Add the next connection step to app_search results.',
  createdAt: '2026-10-12T10:00:00Z', embeddingStatus: 'indexed', embeddingModel: 'fixture', similarity: null,
}
const failed = { tools: ['connector_instance_create', 'connector_instance_probe'], embeddingStatus: 'failed' as const }

export const reportsFor = (state: string): SystemToolFeedbackReport[] => {
  if (state === 'empty') return []
  if (state === 'entry' || state === 'paged') {
    return [sample, ...Array.from({ length: state === 'entry' ? 26 : 66 }, (_, i) => ({
      ...sample, id: id(i + 10), title: `Connection procedure issue ${i + 1}`,
      createdAt: new Date(Date.parse(sample.createdAt) + (i + 1) * 1000).toISOString(),
      ...(i === 25 ? failed : {}),
    }))]
  }
  return [sample, { ...sample, id: id(7), title: 'The connection form was hard to find after app discovery' },
    { ...sample, ...failed, id: id(8), title: 'MCP transport instructions omitted how to check the connection' }]
}

export const reportList = (rows: SystemToolFeedbackReport[], params: URLSearchParams, semanticAvailable: boolean) => {
  const anchor = params.get('similarTo')
  const query = params.get('query')?.toLowerCase()
  const tool = params.get('tool')
  const status = params.get('status')
  const sort = params.get('sort')
  const reports = rows.filter((row) =>
    (!anchor || (row.id !== anchor && row.embeddingStatus === 'indexed'))
    && (!query || row.title.toLowerCase().includes(query))
    && (!tool || row.tools.includes(tool))
    && (!status || status === 'all' || row.embeddingStatus === status)
  ).map((row) => ({
    ...row, similarity: semanticAvailable && (anchor || query) && row.embeddingStatus === 'indexed' ? 0.89 : null,
  }))
  reports.sort((a, b) => sort === 'oldest' ? a.createdAt.localeCompare(b.createdAt)
    : sort === 'similarity' ? (b.similarity ?? 0) - (a.similarity ?? 0) : b.createdAt.localeCompare(a.createdAt))
  const limit = Number(params.get('limit') ?? 25)
  const page = Number(params.get('page') ?? 1)
  return { reports: reports.slice((page - 1) * limit, page * limit), total: reports.length, semanticAvailable }
}
