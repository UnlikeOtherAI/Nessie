import { useTranslation } from 'react-i18next'
import type { WorkflowTemplateRecord } from '../../../lib/api-client'
import type { PagedList } from '../../../facades/pagination/usePagedList'
import { Button } from '../../primitives/Button'
import { Pill } from '../../primitives/Pill'
import { Skeleton } from '../../primitives/Skeleton'
import { ColumnBrowserColumn } from '../../shared/column-browser/ColumnBrowserColumn'
import { EmptyState } from '../../shared/EmptyState'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'
import { WorkflowImportButton } from './WorkflowImportButton'
import { formatRelativeTime, formatTimestamp } from './presentation'

/**
 * The badge beside a workflow on the list.
 *
 * It reads the server's aggregate rather than counting a page of rows the
 * browser happens to hold — which is what it did before, and which stopped
 * being true the moment list endpoints started returning 25 rows instead of
 * every row. An absent summary means the endpoint did not report one, which
 * is not the same as zero, so the badge says nothing rather than "draft".
 */
export const summarizeInstallations = (
  summary: WorkflowTemplateRecord['installationSummary'],
  t: (key: string, options?: Record<string, unknown>) => string,
): { label: string; tone: 'accent' | 'danger' | 'muted' | 'success' | 'warning' } | null => {
  if (!summary) return null
  if (summary.total === 0) return { label: t('draft'), tone: 'muted' }
  if (summary.active > 0) {
    return {
      label: summary.active === summary.total ? t('active') : t('activeOf', { active: summary.active, total: summary.total }),
      tone: 'success',
    }
  }
  return { label: t('inactive', { count: summary.total }), tone: 'muted' }
}

type WorkflowsListColumnProps = {
  /**
   * Whether this viewer may author workflows (organisation owner or admin —
   * the server's rule for create, edit, delete and import). Without it the
   * column is read-only: no list to search, no Import, and the empty line
   * says what access is needed instead of inviting a build that would fail.
   */
  canAuthor: boolean
  /** Whether the visual designer can open here; the empty line points elsewhere when it cannot. */
  designerAvailable: boolean
  failedRunsCount: number
  filteredTemplates: WorkflowTemplateRecord[]
  onImported: (template: WorkflowTemplateRecord) => void
  onNewWorkflow: () => void
  onSelectTemplate: (template: WorkflowTemplateRecord) => void
  onShowFailedRuns: () => void
  searchQuery: string
  selectedTemplateId: string | undefined
  setSearchQuery: (value: string) => void
  sortedTemplatesCount: number
  templatesList: PagedList<WorkflowTemplateRecord>
}

/**
 * The Workflows tab's first column: the workflow templates list, with the two
 * failed-run drill-down doorway and the search field that narrows it. Automations owns the screen's
 * header and its New workflow action, so this column is a section of it.
 */
export const WorkflowsListColumn = ({
  canAuthor,
  designerAvailable,
  failedRunsCount,
  filteredTemplates,
  onImported,
  onNewWorkflow,
  onSelectTemplate,
  onShowFailedRuns,
  searchQuery,
  selectedTemplateId,
  setSearchQuery,
  sortedTemplatesCount,
  templatesList,
}: WorkflowsListColumnProps) => {
  const { t } = useTranslation('workflows')
  const { t: tCommon } = useTranslation('common')
  return (
    <ColumnBrowserColumn footer={<PaginationFooter
                  canNext={templatesList.canNext}
                  canPrevious={templatesList.canPrevious}
                  compact

                  label={templatesList.label}
                  onPageChange={templatesList.onPageChange}
                  onPageSizeChange={templatesList.onPageSizeChange}
                  page={templatesList.page}
                  pageCount={templatesList.pageCount}
                  pageSize={templatesList.pageSize}
                />}
      key="workflows"
      title={canAuthor ? t('workflowCount', { count: templatesList.total ?? sortedTemplatesCount }) : t('workflows')}
    >
      <button
        className="mb-3 flex w-full items-center justify-between rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] px-3 py-2 text-left hover:bg-[var(--overlay-weak)]"
        data-testid="failed-runs-toggle"
        onClick={onShowFailedRuns}
        type="button"
      >
        <span className="text-sm font-medium text-[var(--tx)]">
          {t('failedToggle')}
        </span>
        <Pill tone={failedRunsCount > 0 ? 'danger' : 'muted'}>
          {t('failedCount', { count: failedRunsCount })}
        </Pill>
      </button>
      {canAuthor ? (
        <div className="grid gap-3">
          <div className="flex items-start gap-2">
            <input
              autoComplete="off"
              className="admin-input flex-1"
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={t('searchWorkflows')}
              type="search"
              value={searchQuery}
            />
            <WorkflowImportButton onImported={onImported} />
          </div>
          {/* Search narrows only the loaded page: `/api/v1/workflows` has no
              server-side text filter to page a search against, so paging past
              the first screen and searching are two different ways to reach
              more templates rather than one combined query.

              A list whose shape is already known shows that shape while it
              loads rather than the word Loading (docs/navigation/overview.md §14); the
              kit's QueryState still owns the error and empty lines. */}
          {templatesList.query.isLoading ? (
            <Skeleton className="py-4" count={4} variant="list" />
          ) : (
            <QueryState
              emptyLabel={t('noSearchResults')}
              errorLabel={t('loadWorkflowsError')}
              isEmpty={sortedTemplatesCount > 0 && filteredTemplates.length === 0}
              loadingLabel={t('loadingWorkflows')}
              query={templatesList.query}
            >
              {() => sortedTemplatesCount === 0 ? (
                <EmptyState
                  action={designerAvailable ? (
                    <Button onClick={onNewWorkflow} variant="primary">{t('newWorkflowFromList')}</Button>
                  ) : undefined}
                >
                  {t(designerAvailable ? 'noWorkflows' : 'noWorkflowsSmallScreen')}
                </EmptyState>
              ) : (
                <>
                  <RowList label={t('workflows')}>
                    {filteredTemplates.map((template) => {
                      const summary = summarizeInstallations(template.installationSummary, t)

                      return (
                        <Row
                          key={template.id}
                          onClick={() => onSelectTemplate(template)}
                          selected={template.id === selectedTemplateId}
                          subtitle={
                            `v${template.version} · ${t('stepCount', { count: template.graph.steps.length })}`
                            + (template.installationSummary?.total
                              ? ` · ${t('installationCount', { count: template.installationSummary.total })}`
                              : '')
                            + ' · '
                            + (formatRelativeTime(template.updatedAt)
                              ?? formatTimestamp(template.updatedAt))
                          }
                          title={
                            <span className="flex items-center gap-2">
                              <span className="min-w-0 flex-1 truncate">
                                {template.name}
                              </span>
                              {summary ? (
                                <Pill height="control" tone={summary.tone}>
                                  {summary.label}
                                </Pill>
                              ) : null}
                            </span>
                          }
                        />
                      )
                    })}
                  </RowList>

                </>
              )}
            </QueryState>
          )}
        </div>
      ) : (
        <EmptyState>{tCommon('adminAccessRequired')}</EmptyState>
      )}
    </ColumnBrowserColumn>
  )
}
