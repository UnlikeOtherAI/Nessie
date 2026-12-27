import { Skeleton } from '../../primitives/Skeleton'
import type { SystemToolFeedbackReport } from '@nessie/schemas'
import { Icon } from '../../primitives/icons/Icon'
import { DataTable } from '../../shared/DataTable'
import { Input, Select } from '../../shared/FormControls'
import { PageBody, PageFooter } from '../../shared/PageBody'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { ScreenHeader } from '../../shared/ScreenHeader'

export const feedbackWordKeys = [
  'title', 'description', 'superusersOnly', 'search', 'searchText', 'searchPlaceholder', 'tool', 'toolPlaceholder',
  'indexing', 'all', 'indexed', 'pending', 'failed', 'sort', 'newest', 'oldest', 'similarity', 'report', 'reported',
  'match', 'empty', 'emptyFiltered', 'open', 'loadError', 'semanticUnavailable', 'indexingExplanation',
  'groupOf', 'allReports', 'groupExplanation', 'showGroup', 'expected', 'discovered', 'effort', 'suggestedFix',
  'provenance', 'provenanceExplanation', 'teamId', 'userId', 'agentId', 'runId', 'voiceSessionId', 'organizationId',
  'noRequester', 'notApplicable', 'noTeam', 'loading',
] as const
export type FeedbackWords = Record<typeof feedbackWordKeys[number], string>
export type FeedbackFilters = { query: string; tool: string; status: string; sort: string; page: number; limit: number }

/** One procedural report list, shared by the live page and its browser fixture. */
export const ToolFeedbackView = ({ words: w, reports, total, filters, onChange, onOpen,
  groupTitle, onClearGroup, loading, error, semanticAvailable, permitted = true,
}: {
  words: FeedbackWords; reports: SystemToolFeedbackReport[]; total: number; filters: FeedbackFilters;
  onChange: (next: Partial<FeedbackFilters>) => void; onOpen: (report: SystemToolFeedbackReport) => void;
  groupTitle?: string; onClearGroup?: () => void; loading?: boolean; error?: boolean;
  semanticAvailable?: boolean; permitted?: boolean;
}) => (
  <div className="flex h-full flex-col" data-testid="tool-feedback-list">
    <ScreenHeader title={w.title} />
    <PageBody>
      {!permitted ? <p role="status">{w.superusersOnly}</p> : <>
        <p className="text-sm text-[color:var(--tx3)]">{w.description}</p>
        {groupTitle ? <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm">{w.groupOf}: <strong>{groupTitle}</strong></p>
          <button className="admin-button" onClick={onClearGroup}>{w.allReports}</button>
          <p className="w-full text-xs text-[color:var(--tx3)]">{w.groupExplanation}</p>
        </div> : null}
        <form className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(event) => event.preventDefault()}>
          <label className="grid gap-1 text-sm">{groupTitle ? w.searchText : w.search}
            <Input maxLength={500} value={filters.query}
              onChange={(event) => onChange({ query: event.target.value, page: 1 })}
              placeholder={w.searchPlaceholder} />
          </label>
          <label className="grid gap-1 text-sm">{w.tool}
            <Input maxLength={100} value={filters.tool}
              onChange={(event) => onChange({ tool: event.target.value, page: 1 })}
              placeholder={w.toolPlaceholder} />
          </label>
          <label className="grid gap-1 text-sm">{w.indexing}
            <Select aria-label={w.indexing} value={filters.status}
              onChange={(event) => onChange({ status: event.target.value, page: 1 })}>
              {(['all', 'indexed', 'pending', 'failed'] as const)
                .map((value) => <option key={value} value={value}>{w[value]}</option>)}
            </Select>
          </label>
          <label className="grid gap-1 text-sm">{w.sort}
            <Select aria-label={w.sort} value={filters.sort}
              onChange={(event) => onChange({ sort: event.target.value, page: 1 })}>
              {(['newest', 'oldest', ...(filters.query.trim() || groupTitle ? ['similarity' as const] : [])] as const)
                .map((value) => <option key={value} value={value}>{w[value]}</option>)}
            </Select>
          </label>
        </form>
        {(filters.query.trim() || groupTitle || filters.sort === 'similarity') && semanticAvailable === false
          ? <p role="status" className="text-sm text-[color:var(--tx3)]">{w.semanticUnavailable}</p> : null}
        <p className="text-xs text-[color:var(--tx3)]">{w.indexingExplanation}</p>
        {error ? <p role="alert">{w.loadError}</p> : <DataTable
          columns={[
            { key: 'title', header: w.report, render: (row) => <div className="grid gap-1">
              <span className="break-words whitespace-normal font-medium">{row.title}</span>
              <span className="break-all whitespace-normal text-xs text-[color:var(--tx3)]">
                {row.tools.join(', ')} · {w[row.embeddingStatus]}</span>
              <span className="text-xs text-[color:var(--tx3)] sm:hidden">
                {new Date(row.createdAt).toLocaleDateString()}
                {row.similarity === null ? '' : ` · ${w.match}: ${row.similarity.toFixed(2)}`}
              </span>
            </div> },
            { key: 'createdAt', header: w.reported, secondary: true,
              render: (row) => new Date(row.createdAt).toLocaleDateString() },
            ...(filters.query.trim() || groupTitle ? [{ key: 'similarity', header: w.match, secondary: true,
              render: (row: SystemToolFeedbackReport) => row.similarity === null ? '—' : row.similarity.toFixed(2) }] : []),
          ]}
          empty={<p className="py-10 text-center text-sm text-[color:var(--tx3)]">
            {filters.query.trim() || filters.tool.trim() || filters.status !== 'all' || groupTitle ? w.emptyFiltered : w.empty}</p>}
          expandable={false} layout="fixed" label={w.title} loading={loading} onRowClick={onOpen}
          rowActionLabel={(row) => `${w.open}: ${row.title}`} rowKey={(row) => row.id} rows={reports} />}
      </>}
    </PageBody>
    {permitted ? <PageFooter><PaginationFooter
      canNext={filters.page * filters.limit < total} canPrevious={filters.page > 1}
      label={`${total === 0 ? 0 : (filters.page - 1) * filters.limit + 1}–${Math.min(filters.page * filters.limit, total)} / ${total}`}
      onPageChange={(page) => onChange({ page: page + 1 })}
      onPageSizeChange={(limit) => onChange({ limit, page: 1 })}
      page={filters.page - 1} pageCount={Math.max(1, Math.ceil(total / filters.limit))} pageSize={filters.limit}
    /></PageFooter> : null}
  </div>
)

export const ToolFeedbackDetailView = ({ words: w, report, onGroup, onBack, preview = false,
  loading, error, permitted = true }: {
  words: FeedbackWords; report?: SystemToolFeedbackReport; onGroup: () => void;
  loading?: boolean; error?: boolean; permitted?: boolean;
  onBack?: () => void; preview?: boolean;
}) => (
  <div className="flex h-full flex-col" data-testid="tool-feedback-detail">
    <ScreenHeader title={w.report} leading={<Icon name="tools" />} onBack={onBack} flowOwnsBack={preview}
      actions={permitted && report?.embeddingStatus === 'indexed'
        ? [{ id: 'group', label: w.showGroup, priority: 100, primary: true, onSelect: onGroup }] : []} />
    <PageBody>
      {!permitted ? <p>{w.superusersOnly}</p> : loading ? <Skeleton label={w.loading} variant="detail" /> : error ? <p role="alert">{w.loadError}</p>
        : report ? <>
          <h2 className="text-lg font-medium">{report.title}</h2>
          <p className="text-sm text-[color:var(--tx3)]">{report.tools.join(', ')} · {w[report.embeddingStatus]}</p>
          <dl className="grid gap-5">
            {(['expected', 'discovered', 'effort', 'suggestedFix'] as const).map((field) => report[field] ? <div key={field}>
              <dt className="mb-1 font-medium">{w[field]}</dt>
              <dd className="whitespace-pre-wrap text-sm">{report[field]}</dd>
            </div> : null)}
          </dl>
          <div className="grid gap-2 border-t border-[color:var(--sep)] pt-5">
            <h2 className="font-medium">{w.provenance}</h2>
            <p className="text-xs text-[color:var(--tx3)]">{w.provenanceExplanation}</p>
            <dl className="grid gap-2 text-xs">
              {(['teamId', 'userId', 'agentId', 'runId', 'voiceSessionId', 'organizationId'] as const)
                .filter((field) => field !== 'voiceSessionId' || report.voiceSessionId).map((field) => <div key={field}>
                <dt className="text-[color:var(--tx3)]">{w[field]}</dt>
                <dd className="break-all font-mono">{report[field]
                  ?? (field === 'userId' ? w.noRequester : field === 'teamId' ? w.noTeam : w.notApplicable)}</dd>
              </div>)}
            </dl>
          </div>
        </> : null}
    </PageBody>
  </div>
)
