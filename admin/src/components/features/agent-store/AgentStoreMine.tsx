import type { AgentStoreMineRow } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useMyAgentListings } from '../../../facades/agent-store/publish-hooks'
import { Notice } from '../../primitives/Notice'
import { Pill, type PillTone } from '../../primitives/Pill'
import { Skeleton } from '../../primitives/Skeleton'
import { EmptyState } from '../../shared/EmptyState'
import { PageFooter } from '../../shared/PageBody'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { Row, RowList } from '../../shared/RowList'
import { ListingAvatar } from './ListingAvatar'
import { useStoreDates } from './agent-store-dates'
import { mineRowAction, mineRowState, type MineRowState } from './mine-view'

type AgentStoreMineProps = {
  onPublishAgent: () => void
}

const STATE_TONE: Record<MineRowState, PillTone> = {
  attention: 'warning',
  changes_requested: 'warning',
  draft: 'muted',
  failed: 'danger',
  in_review: 'info',
  listed_global: 'success',
  listed_organization: 'success',
  listed_team: 'success',
  preparing: 'info',
  ready: 'accent',
  rejected: 'danger',
  removed: 'danger',
  withdrawn: 'muted',
}

/**
 * Agent Store › Yours — what this person has published or is publishing, each
 * in its state with the one action that state calls for. A list, not a shelf:
 * these are things a person owns, not a store to browse.
 */
export const AgentStoreMine = ({ onPublishAgent }: AgentStoreMineProps) => {
  const { t } = useTranslation('agentStore')
  const dates = useStoreDates()
  // A page at a time under the same footer as the Agents list.
  const list = useMyAgentListings()
  const { isError, isPending } = list.query
  const rows = list.items
  const nothingAtAll = rows.length === 0 && list.page === 0 && !list.canNext

  const stateLabel = (row: AgentStoreMineRow, state: MineRowState): string => {
    const labels: Record<MineRowState, string> = {
      attention: t('mine.stateAttention'),
      changes_requested: t('mine.stateChangesRequested'),
      draft: t('mine.stateDraft'),
      failed: t('mine.stateFailed'),
      in_review: t('mine.stateInReview'),
      listed_global: t('mine.stateListedGlobal'),
      listed_organization: t('mine.stateListedOrganization'),
      listed_team: t('mine.stateListedTeam'),
      preparing: t('mine.statePreparing'),
      ready: t('mine.stateReady'),
      rejected: t('mine.stateRejected'),
      removed: t('mine.stateRemoved'),
      withdrawn: t('mine.stateWithdrawn'),
    }
    if (state !== 'attention' || !row.openVersion) return labels[state]
    const parts = [
      row.openVersion.toFix > 0 ? t('mine.stateAttentionFix', { count: row.openVersion.toFix }) : null,
      row.openVersion.toDecide > 0 ? t('mine.stateAttentionDecide', { count: row.openVersion.toDecide }) : null,
    ].filter(Boolean)
    return `${labels.attention} — ${parts.join(' · ')}`
  }

  return (
    <>
    <div className="admin-page-body admin-content-page-body min-h-0 flex-1 overflow-y-auto px-0 py-4">
      {isPending ? (
        <Skeleton variant="list" />
      ) : isError ? (
        <Notice data-testid="agent-store-mine-error" role="alert" tone="danger">{t('mine.loadError')}</Notice>
      ) : nothingAtAll ? (
        <div data-testid="agent-store-mine-empty">
          <EmptyState
            action={(
              <button
                className="admin-button admin-button-primary"
                data-testid="agent-store-mine-publish"
                onClick={onPublishAgent}
                type="button"
              >
                {t('store.publishAgent')}
              </button>
            )}
          >
            {t('mine.empty')}
          </EmptyState>
        </div>
      ) : (
        <RowList label={t('store.yours')}>
          {rows.map((row) => {
            const state = mineRowState(row)
            const action = mineRowAction(row, state)
            const version = row.openVersion?.number ?? row.version
            return (
              <Row
                data={{ 'data-state': state, 'data-testid': `agent-store-mine-row-${row.slug}` }}
                key={row.slug}
                leading={(
                  <ListingAvatar
                    avatarUrl={row.avatarUrl}
                    backgroundColor={row.avatarBackgroundColor}
                    name={row.name}
                    size={36}
                  />
                )}
                subtitle={(
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate">
                      {[
                        version ? t('mine.version', { number: version }) : null,
                        t('mine.updated', { when: dates.relative(row.updatedAt) }),
                      ].filter(Boolean).join(' · ')}
                    </span>
                    {row.note ? (
                      <span className="truncate text-[color:var(--tx2)]">“{row.note}”</span>
                    ) : null}
                  </span>
                )}
                title={(
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="truncate font-medium text-[color:var(--tx)]">{row.name}</span>
                    <Pill tone={STATE_TONE[state]} uppercase={false}>{stateLabel(row, state)}</Pill>
                  </span>
                )}
                trailing={(
                  <Link
                    className={
                      action.kind === 'continue'
                        ? 'admin-button admin-button-compact admin-button-primary'
                        : 'admin-button admin-button-compact admin-button-secondary'
                    }
                    data-testid="agent-store-mine-action"
                    to={action.href}
                  >
                    {action.kind === 'continue' ? t('mine.continue') : t('mine.open')}
                  </Link>
                )}
              />
            )
          })}
        </RowList>
      )}
    </div>
    {nothingAtAll ? null : <PageFooter><PaginationFooter {...list} /></PageFooter>}
    </>
  )
}
