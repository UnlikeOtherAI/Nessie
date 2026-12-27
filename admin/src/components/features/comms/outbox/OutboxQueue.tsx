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
  onClearLifecycle, onClearRequest, onClearUnsent, onListRetry, onQuickSend, onQuickSkip, onSelectView,
  requestTitle, resize, selectedId, stageLabel, truncated = false,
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
  onClearLifecycle?: (() => void) | undefined
  onClearRequest?: (() => void) | undefined
  onClearUnsent?: (() => void) | undefined
  onListRetry?: (() => void) | undefined
  onQuickSend?: ((item: OutboxItem) => void) | undefined
  onQuickSkip?: ((item: OutboxItem) => void) | undefined
  onSelectView: (view: OutboxView | null) => void
  requestTitle?: string | undefined
  resize?: ColumnEdgeResize
  selectedId?: string
  stageLabel?: string | undefined
  truncated?: boolean
}) => {
  const { t } = useTranslation('commsOutbox')
  const { t: common } = useTranslation('common')
  const navigate = useOpenRoute()
  const rows = outboxItemsIn(items, criteria)
  const hasScopeChip = Boolean(criteria.request || criteria.unsent || criteria.lifecycle)
  const requestLabel = t('queue.requestChip', { request: requestTitle ?? t('menu.requests') })
  return (
    <aside
      className={`relative flex h-full min-h-0 min-w-0 flex-col border-r border-[color:var(--sep)] bg-[color:var(--panel)] ${
        resize ? 'shrink-0' : 'w-full'}`}
      style={resize ? { width: resize.width } : undefined}
    >
      <OutboxCategoryBar counts={counts} criteria={criteria} onSelectView={onSelectView} />
      {hasScopeChip ? (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[color:var(--sep)] px-3 py-1.5 text-xs text-[color:var(--tx2)]">
          {criteria.unsent ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[color:var(--bg2)] px-2.5 py-0.5 font-medium text-[color:var(--tx)]">
              <span>{t('sales.unsent')}</span>
              {onClearUnsent ? (
                <button
                  aria-label={common('removeNamed', { name: t('sales.unsent') })}
                  className="text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
                  onClick={onClearUnsent}
                  type="button"
                >
                  ×
                </button>
              ) : null}
            </span>
          ) : null}
          {criteria.lifecycle ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[color:var(--bg2)] px-2.5 py-0.5 font-medium text-[color:var(--tx)]">
              <span>{stageLabel ?? criteria.lifecycle}</span>
              {onClearLifecycle ? (
                <button
                  aria-label={common('removeNamed', { name: stageLabel ?? criteria.lifecycle })}
                  className="text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
                  onClick={onClearLifecycle}
                  type="button"
                >
                  ×
                </button>
              ) : null}
            </span>
          ) : null}
          {criteria.request ? (
            <span className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full bg-[color:var(--bg2)] px-2.5 py-0.5 font-medium text-[color:var(--tx)]">
              <span className="truncate">{requestLabel}</span>
              {onClearRequest ? (
                <button
                  aria-label={common('removeNamed', { name: requestLabel })}
                  className="shrink-0 text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
                  onClick={onClearRequest}
                  type="button"
                >
                  ×
                </button>
              ) : null}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="relative min-h-0 flex-1 overflow-y-auto" data-phone-root-scroll>
        {onListRetry && <p role="alert" className="m-3 text-sm">{t('queue.unavailable')}{' '}
          <button type="button" className="text-[color:var(--lnk)] underline" onClick={onListRetry}>{t('history.retry')}</button>
        </p>}
        {loading || (onListRetry && !rows.length) ? null : criteria.delivery && rows.length === 0 ? (
          <EmptyState className="m-3">{t('tracking.noMatches')}</EmptyState>
        ) : criteria.mine && rows.length === 0 ? (
          <EmptyState className="m-3">{t('empty.mine')}</EmptyState>
        ) : firstTime && rows.length === 0 ? (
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
