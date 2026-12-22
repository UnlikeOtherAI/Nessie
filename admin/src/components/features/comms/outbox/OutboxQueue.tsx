import type { OutboxView, OutboxViewCounts } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'

import { ColumnEdgeResizer, type ColumnEdgeResize } from '../../../shared/ColumnEdgeResizer'
import { EmptyState } from '../../../shared/EmptyState'
import { ReplacementStageLink } from '../ReplacementStageLink'
import { OutboxCategoryBar } from './OutboxCategoryBar'
import { OutboxQueueRow } from './OutboxQueueRow'
import {
  outboxItemPath, outboxItemsIn, outboxPath, type OutboxCriteria, type OutboxItem,
} from '../../../../facades/comms/outbox-model'

/**
 * The Outbox's list: top category pills with real-time counts, then plain
 * edge-to-edge Apple Mail-style rows with swipe quick actions and smooth
 * single-row exit transitions.
 */
export const OutboxQueue = ({
  busyId, counts, criteria, exitingIds, firstTime, items, loading = false, nextPage, now,
  onListRetry, onQuickSend, onQuickSkip, onSelectView, resize, selectedId, truncated = false,
}: {
  busyId?: string | undefined
  counts?: OutboxViewCounts | undefined
  criteria: OutboxCriteria
  exitingIds?: ReadonlySet<string> | undefined
  /** No agent has prepared anything for this reader yet. */
  firstTime: boolean
  items: readonly OutboxItem[]
  loading?: boolean
  nextPage?: { busy: boolean; open: () => void } | undefined
  now: number
  onListRetry?: (() => void) | undefined
  onQuickSend?: ((item: OutboxItem) => void) | undefined
  onQuickSkip?: ((item: OutboxItem) => void) | undefined
  onSelectView: (view: OutboxView | null) => void
  resize?: ColumnEdgeResize
  selectedId?: string
  truncated?: boolean
}) => {
  const { t } = useTranslation('commsOutbox')
  const navigate = useOpenRoute()
  const rows = outboxItemsIn(items, criteria)
  return (
    <aside
      className={`relative flex h-full min-h-0 min-w-0 flex-col border-r border-[color:var(--sep)] bg-[color:var(--panel)] ${
        resize ? 'shrink-0' : 'w-full'}`}
      style={resize ? { width: resize.width } : undefined}
    >
      <OutboxCategoryBar counts={counts} criteria={criteria} onSelectView={onSelectView} />
      <div className="relative min-h-0 flex-1 overflow-y-auto" data-phone-root-scroll>
        {onListRetry && <p role="alert" className="m-3 text-sm">{t('queue.unavailable')}{' '}
          <button type="button" className="text-[color:var(--lnk)] underline" onClick={onListRetry}>{t('history.retry')}</button>
        </p>}
        {loading || (onListRetry && !rows.length) ? null : criteria.delivery && rows.length === 0 ? (
          <EmptyState className="m-3">{t('tracking.noMatches')}</EmptyState>
        ) : criteria.mine && rows.length === 0 ? (
          <EmptyState className="m-3">{t('empty.mine')}</EmptyState>
        ) : firstTime && criteria.view === 'to_review' && rows.length === 0 ? (
          <EmptyState className="m-3" title={t('empty.firstTitle')}>{t('empty.firstBody')}</EmptyState>
        ) : rows.length === 0 ? (
          <EmptyState className="m-3">{criteria.lifecycle ? <>
            <span>{t('empty.lifecycle')}</span>{' '}
            <ReplacementStageLink stageKey={criteria.lifecycle}
              open={lifecycle => void navigate(outboxPath({ ...criteria, lifecycle }))} />
            <button className="text-[color:var(--lnk)] underline" type="button"
              onClick={() => void navigate(outboxPath({ view: criteria.view }))}>{t('empty.openQueue')}</button>
          </> : criteria.unsent && criteria.allStatuses ? t('empty.unsent') : t(`empty.${criteria.view}`)}</EmptyState>
        ) : rows.map((item) => (
          <OutboxQueueRow
            busy={busyId === item.id}
            exiting={exitingIds?.has(item.id) === true}
            item={item}
            key={item.id}
            now={now}
            onQuickSend={onQuickSend}
            onQuickSkip={onQuickSkip}
            selected={item.id === selectedId}
            to={outboxItemPath(item.id, criteria)}
          />
        ))}
        {nextPage ? <button className="admin-button admin-button-secondary m-3" disabled={nextPage.busy}
          type="button" onClick={nextPage.open}>{t('queue.more')}</button>
          : truncated ? <p className="px-3 py-3 text-xs text-[color:var(--tx3)]">{t('queue.truncated')}</p> : null}
      </div>
      {resize ? <ColumnEdgeResizer edge="end" label={t('queue.resize')} {...resize} /> : null}
    </aside>
  )
}
