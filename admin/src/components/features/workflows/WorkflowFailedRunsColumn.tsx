import { useTranslation } from 'react-i18next'
import type { WorkflowRunRecord } from '../../../lib/api-client'
import type { PagedList } from '../../../facades/pagination/usePagedList'
import { Pill } from '../../primitives/Pill'
import { ColumnBrowserColumn } from '../../shared/column-browser/ColumnBrowserColumn'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'
import { formatRelativeTime, formatTimestamp, getRunTone, workflowReasonText } from './presentation'

type WorkflowFailedRunsColumnProps = {
  failedRuns: WorkflowRunRecord[]
  failedRunsList: PagedList<WorkflowRunRecord>
  onBack: () => void
  onSelectRun: (run: WorkflowRunRecord) => void
}

/** W29's triage surface — one cross-installation answer to "what broke last
 *  night". Opens straight onto the failed run's detail. */
export const WorkflowFailedRunsColumn = ({
  failedRuns,
  failedRunsList,
  onBack,
  onSelectRun,
}: WorkflowFailedRunsColumnProps) => {
  const { t } = useTranslation('workflows')
  return (
  <ColumnBrowserColumn footer={<PaginationFooter
            canNext={failedRunsList.canNext}
            canPrevious={failedRunsList.canPrevious}
            compact

            label={failedRunsList.label}
            onPageChange={failedRunsList.onPageChange}
            onPageSizeChange={failedRunsList.onPageSizeChange}
            page={failedRunsList.page}
            pageCount={failedRunsList.pageCount}
            pageSize={failedRunsList.pageSize}
          />}
    key="failed-runs"
    onBack={onBack}
    showBack
    title={`${t('failedRuns')} (${failedRunsList.total ?? failedRuns.length})`}
  >
    <QueryState
      emptyLabel={t('noFailedRuns')}
      errorLabel={t('failedRunsError')}
      isEmpty={failedRuns.length === 0}
      loadingLabel={t('loadingFailedRuns')}
      query={failedRunsList.query}
    >
      {() => (
        <>
          <RowList label={t('failedRuns')}>
            {failedRuns.map((run) => (
              <Row
                key={run.id}
                onClick={() => onSelectRun(run)}
                subtitle={
                  `${workflowReasonText(run.errorMessage ?? run.summary, t) ?? t('failedRuns')} · `
                  + `${formatRelativeTime(run.finishedAt ?? run.updatedAt)
                    ?? formatTimestamp(run.updatedAt)}`
                }
                title={
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">
                      {t('run')} {run.id.slice(0, 8)}
                    </span>
                    <Pill height="control" tone={getRunTone(run.status)}>
                      {t(`runStatus.${run.status}`, { defaultValue: run.status })}
                    </Pill>
                  </span>
                }
              />
            ))}
          </RowList>

        </>
      )}
    </QueryState>
  </ColumnBrowserColumn>
  )
}
