import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import type { AgentStoreReviewStatus, AgentStoreSubmissionRow } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useAgentStoreReviewQueue } from '../../../../facades/agent-store/review-hooks'
import { CatalogueReadError } from '../../apps/CatalogueChrome'
import { Pill, type PillTone } from '../../../primitives/Pill'
import { DataTable, type DataTableColumn } from '../../../shared/DataTable'
import { EmptyState } from '../../../shared/EmptyState'
import { ListingAvatar } from '../ListingAvatar'
import { useStoreDates } from '../agent-store-dates'
import { agentStoreSubmissionHref } from '../agent-store-view'

const DECISION_TONE: Record<NonNullable<AgentStoreSubmissionRow['decision']>, PillTone> = {
  approve: 'success',
  reject: 'danger',
  request_changes: 'warning',
}

/**
 * The submissions waiting for a super-admin, oldest first, or the decisions
 * already made. A queue because moderating one is the reviewer's job — it is
 * not a list of approvals: no run is paused and nobody's agent is asking.
 */
export const ReviewQueue = ({ status }: { status: AgentStoreReviewStatus }) => {
  const { t } = useTranslation('agentStore')
  const dates = useStoreDates()
  const navigate = useOpenRoute()
  const { data, isError, isPending, refetch } = useAgentStoreReviewQueue(status, true)
  const decisionLabel: Record<NonNullable<AgentStoreSubmissionRow['decision']>, string> = {
    approve: t('review.decisionApprove'),
    reject: t('review.decisionReject'),
    request_changes: t('review.decisionChanges'),
  }
  const columns: DataTableColumn<AgentStoreSubmissionRow>[] = [
    {
      header: t('review.columnAgent'),
      key: 'agent',
      render: (row) => (
        <span className="flex min-w-0 items-center gap-3">
          <ListingAvatar
            avatarUrl={row.avatarUrl}
            backgroundColor={row.avatarBackgroundColor}
            name={row.name}
            size={32}
          />
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium text-[color:var(--tx)]">{row.name}</span>
            <span className="truncate text-xs text-[color:var(--tx3)]">
              {[row.role, [row.organizationName, row.publisherName].filter(Boolean).join(' · ')].filter(Boolean).join(' — ')}
            </span>
          </span>
        </span>
      ),
    },
    {
      header: t('review.columnSent'),
      key: 'sent',
      render: (row) => dates.relative(row.submittedAt),
      secondary: true,
    },
    {
      header: t('review.columnVersion'),
      key: 'version',
      render: (row) => row.number,
      secondary: true,
    },
    status === 'waiting'
      ? {
        header: t('review.columnKept'),
        key: 'kept',
        render: (row) => (row.keptFindings > 0 ? row.keptFindings : '—'),
        secondary: true,
      }
      : {
        header: t('review.columnDecision'),
        key: 'decision',
        render: (row) => row.decision
          ? <Pill tone={DECISION_TONE[row.decision]} uppercase={false}>{decisionLabel[row.decision]}</Pill>
          : null,
      },
  ]

  if (isError) {
    return <CatalogueReadError label={t('review.loadError')} onRetry={() => void refetch()} testId="review-queue-error" />
  }

  return (
    <div className="grid gap-3" data-testid={`review-queue-${status}`}>
      <DataTable
        columns={columns}
        empty={(
          <EmptyState>{status === 'waiting' ? t('review.empty') : t('review.emptyDecided')}</EmptyState>
        )}
        expandable={false}
        label={t('review.title')}
        loading={isPending}
        onRowClick={(row) => void navigate(agentStoreSubmissionHref(row.versionId))}
        rowActionLabel={(row) => `${t('review.open')}: ${row.name}`}
        rowKey={(row) => row.versionId}
        rows={data?.submissions ?? []}
      />
      {data && data.total > data.submissions.length ? (
        <p className="text-xs text-[color:var(--tx3)]" data-testid="review-queue-more">
          {t('store.truncated', { shown: data.submissions.length })}
        </p>
      ) : null}
    </div>
  )
}
